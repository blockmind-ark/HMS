import { createHash } from "node:crypto";
import { Prisma, type ApprovalRequest, type Medicine } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../prisma";
import { pharmacyDate, sellableStock } from "./availability";
import { fieldsFromSnapshot, intakeSpecification, type IntakeSnapshot } from "./intake-fields";

export const stockSources = ["PURCHASE_SHEET", "LOW_STOCK", "OUT_OF_STOCK", "STOCK_INTAKE", "CSV_IMPORT"] as const;
export type StockSource = (typeof stockSources)[number];
export type StockActor = { id: string; name?: string | null; role: string };

export class StockIntakeError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const text = z.string().trim().min(1).max(160);
const optionalText = z.preprocess(value => value === "" || value === null ? undefined : value, text.optional());
const isoDate = z.iso.date();
const optionalDate = z.preprocess(value => value === "" || value === null ? undefined : value, isoDate.optional());
const number = (minimum: number, maximum: number, integer = false) =>
  z.preprocess(value => typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value,
    (integer ? z.number().int() : z.number()).min(minimum).max(maximum));
const formSchema = z.object({
  medicineId: optionalText,
  itemName: optionalText,
  genericName: optionalText,
  category: optionalText,
  itemType: z.enum(["MEDICINE", "SURGICAL"]).optional(),
  formPotencySpec: optionalText,
  dosageForm: optionalText,
  strength: optionalText,
  specification: optionalText,
  intent: z.enum(["EXISTING", "NEW"]).optional(),
  batchNo: text.transform(value => value.toUpperCase()),
  expiryDate: isoDate,
  mfgDate: optionalDate,
  purchaseDate: isoDate,
  pkgPacks: number(1, 1_000_000, true),
  nosPerPack: number(1, 1_000_000, true),
  perPackCost: number(0, 10_000_000),
  perUnitSelling: number(0, 10_000_000),
  perOff: number(0, 100).optional(),
  threshold: number(0, 2_147_483_647, true).optional(),
  isCredit: z.boolean(),
  supplierName: optionalText,
  reason: z.string().trim().max(500).optional(),
});

const receivingSchema = z.object({
  physicallyReceived: z.literal(true),
  quantityMatches: z.literal(true),
  batchAndExpiryVerified: z.literal(true),
  purchaseReviewed: z.literal(true),
  confirmedQuantity: z.number().int().positive(),
});

const correctionSchema = formSchema.omit({ medicineId: true, intent: true }).partial().strict().extend({
  receivedQuantity: number(1, 2_147_483_647, true).optional(),
});
const reasonSchema = z.string().trim().min(1).max(500);
const keySchema = z.string().min(12).max(100).regex(/^[a-zA-Z0-9_-]+$/);
const revisionSchema = z.number().int().nonnegative();
type IntakeForm = z.infer<typeof formSchema>;
type Decision = "APPROVED" | "REJECTED" | "CANCELLED";
type Transaction = Prisma.TransactionClient;
type CatalogDetails = Pick<Medicine, "id" | "name" | "genericName" | "category" | "itemType" | "formPotencySpec" | "threshold" | "perOff">;
type PurchaseWithMedicine = Prisma.MedicineInventoryGetPayload<{ include: { medicine: true } }>;

const purchaseInclude = { approval: true, stockBatch: true } satisfies Prisma.MedicineInventoryInclude;
const auditActions = { APPROVED: "STOCK_APPROVED", REJECTED: "STOCK_REJECTED", CANCELLED: "STOCK_CANCELLED" };

function fail(status: number, message: string): never {
  throw new StockIntakeError(status, message);
}

function validate<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    fail(400, issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message);
  }
  return parsed.data;
}

function actorAllowed(actor: StockActor) {
  if (actor.role !== "ADMIN" && actor.role !== "PHARMACIST") fail(403, "Stock intake access is required.");
}

function specification(form: IntakeForm): IntakeForm {
  const combined = intakeSpecification(form);
  if (combined.length > 160) fail(400, "The combined form, strength and specification must be 160 characters or fewer.");
  return combined ? { ...form, formPotencySpec: combined } : form;
}

function validateDatesAndQuantity(form: IntakeForm) {
  const today = pharmacyDate();
  if (form.expiryDate < today) fail(400, "Stock has already expired.");
  if (form.purchaseDate > today || form.purchaseDate > form.expiryDate ||
      (form.mfgDate && (form.mfgDate > form.purchaseDate || form.mfgDate >= form.expiryDate))) {
    fail(400, "Check the manufacturing, purchase and expiry dates.");
  }
  if (form.pkgPacks * form.nosPerPack > 2_147_483_647) fail(400, "Total purchased quantity is too large.");
  return form;
}

const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const itemIdentity = (name: string, generic: string, type: string, spec: string) =>
  digest([normalize(name), normalize(generic), type, normalize(spec)]);
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export async function lockStockIntake(tx: Transaction) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(724005)::text`;
}

async function transaction<T>(work: (tx: Transaction) => Promise<T>, timeout = 15_000) {
  return prisma.$transaction(async tx => {
    // Read Committed gives each waiting writer a fresh snapshot after the transaction lock.
    await lockStockIntake(tx);
    return work(tx);
  }, { isolationLevel: "ReadCommitted", timeout });
}

async function matchingCatalog(tx: Transaction, name: string, generic: string, type: string, spec: string, exceptId?: string) {
  const candidates = await tx.$queryRaw<{ id: string; intakeIdentity: string | null; formPotencySpec: string | null }[]>`
    SELECT "id", "formPotencySpec", "intakeIdentity" FROM "Medicine" WHERE "itemType" = ${type}
      AND regexp_replace(lower(btrim("name")), '[[:space:]]+', ' ', 'g') = ${normalize(name)}
      AND regexp_replace(lower(btrim("genericName")), '[[:space:]]+', ' ', 'g') = ${normalize(generic)}
      AND "id" <> ${exceptId ?? ""}
  `;
  // Legacy items lack a verified identity. Combined and structured form labels use different separators.
  if (candidates.some(item => !item.intakeIdentity)) {
    fail(409, "Select the matching existing medicine to confirm its identity.");
  }
  const compact = (value: string) => normalize(value).replace(/[\s·]+/g, "");
  const match = candidates.filter(item => item.formPotencySpec && compact(item.formPotencySpec) === compact(spec));
  if (match.length > 1) fail(409, "Multiple catalog entries match this medicine. Reconcile the catalog before receiving stock.");
  return match[0]?.id;
}

async function resolveMedicine(tx: Transaction, form: IntakeForm) {
  if (form.intent === "NEW" && !form.dosageForm) fail(400, "Enter the medicine form.");
  if ((form.intent === "EXISTING" && !form.medicineId) || (form.intent === "NEW" && form.medicineId)) {
    fail(400, "Select the appropriate catalog option for this stock request.");
  }
  if (form.medicineId) {
    const medicine = await tx.medicine.findUnique({ where: { id: form.medicineId } });
    if (!medicine) fail(404, "Medicine was not found in the catalog.");
    if (medicine.formPotencySpec && form.formPotencySpec &&
        normalize(medicine.formPotencySpec) !== normalize(form.formPotencySpec)) {
      fail(409, "The specification differs from the selected catalog item.");
    }
    if (!medicine.formPotencySpec && !form.formPotencySpec) fail(400, "Form, potency or specification is required.");
    return { medicine, isNew: false };
  }

  const { itemName, genericName, category, itemType, formPotencySpec } = form;
  if (!itemName || !genericName || !category || !itemType || !formPotencySpec) {
    fail(400, "Name, generic name, category, item type and specification are required.");
  }
  const intakeIdentity = itemIdentity(itemName, genericName, itemType, formPotencySpec);
  const keyed = await tx.medicine.findUnique({ where: { intakeIdentity } });
  const equivalentId = keyed ? undefined : await matchingCatalog(tx, itemName, genericName, itemType, formPotencySpec);
  const existing = keyed ?? (equivalentId ? await tx.medicine.findUniqueOrThrow({ where: { id: equivalentId } }) : null);
  if (existing) {
    if (form.intent === "NEW") fail(409, "This medicine is already in the catalog. Use Update Existing Stock.");
    return { medicine: existing, isNew: false };
  }

  const medicine = await tx.medicine.create({
    data: { name: itemName, genericName, category, itemType, formPotencySpec, intakeIdentity,
      threshold: form.threshold ?? 10, perOff: form.perOff ?? 0 },
  });
  return { medicine, isNew: true };
}

function purchaseData(form: IntakeForm, medicine: CatalogDetails, qtyPurchased = form.pkgPacks * form.nosPerPack) {
  if (qtyPurchased > form.pkgPacks * form.nosPerPack) fail(400, "Received quantity cannot exceed packages × units. Correct the packaging figures first.");
  const perPackCost = money(form.perPackCost);
  const perUnitSelling = money(form.perUnitSelling);
  return {
    medicineId: medicine.id,
    itemName: medicine.name,
    formPotencySpec: medicine.formPotencySpec ?? form.formPotencySpec!,
    pkgPacks: form.pkgPacks,
    nosPerPack: form.nosPerPack,
    qtyPurchased,
    perPackCost,
    totalCost: money(qtyPurchased * perPackCost / form.nosPerPack),
    perUnitCost: perPackCost / form.nosPerPack,
    perUnitSelling,
    totalValue: money(qtyPurchased * perUnitSelling),
    batchNo: form.batchNo,
    expiryDate: new Date(form.expiryDate),
    mfgDate: form.mfgDate ? new Date(form.mfgDate) : null,
    purchaseDate: new Date(form.purchaseDate),
    threshold: form.threshold ?? medicine.threshold,
    perOff: form.perOff ?? medicine.perOff,
    isCredit: form.isCredit,
    supplierName: form.supplierName ?? null,
  };
}

function approvalDetails(form: IntakeForm, medicine: CatalogDetails, purchase: ReturnType<typeof purchaseData>,
  source: StockSource, isNew: boolean) {
  return JSON.stringify({
    ...purchase, medicineName: medicine.name, genericName: medicine.genericName, category: medicine.category,
    itemType: medicine.itemType, isNew, source, reason: form.reason,
    dosageForm: form.dosageForm, strength: form.strength, specification: form.specification,
    batchNumber: purchase.batchNo, quantity: purchase.qtyPurchased,
    purchasePrice: purchase.perUnitCost, sellingPrice: purchase.perUnitSelling,
  });
}

async function audit(tx: Transaction, actor: StockActor, action: string, details: object) {
  await tx.auditLog.create({ data: { userId: actor.id, action, details: JSON.stringify(details) } });
}

async function saveRevision(tx: Transaction, actor: StockActor, approvalId: string, revision: number,
  action: "SUBMITTED" | "RESUBMITTED" | "PHARMACIST_EDIT" | "ADMIN_EDIT", after: string, before?: string, reason?: string, inputHash?: string) {
  await tx.stockIntakeRevision.create({ data: {
    approvalId, revision, action, actorId: actor.id, reason, inputHash,
    after: JSON.parse(after), ...(before ? { before: JSON.parse(before) } : {}),
  } });
}

async function notifyAdmins(tx: Transaction, actor: StockActor, request: { id: string; createdAt: Date },
  purchase: ReturnType<typeof purchaseData>, source: StockSource, kind: string) {
  const admins = await tx.user.findMany({ where: { role: "ADMIN" }, select: { id: true } });
  if (admins.length === 0) fail(409, "No administrator is available to receive a stock request.");
  await tx.stockNotification.createMany({ data: admins.map(admin => ({
    recipientId: admin.id, approvalId: request.id, kind,
    message: `${purchase.itemName} · ${purchase.qtyPurchased} units · batch ${purchase.batchNo} · PKR ${purchase.totalCost.toFixed(2)} · ${actor.name || "Staff"} · ${source.replaceAll("_", " ")}`,
  })) });
}

async function ensureUniquePending(tx: Transaction, purchase: ReturnType<typeof purchaseData>, id?: string) {
  const duplicate = await tx.medicineInventory.findFirst({ where: {
    medicineId: purchase.medicineId, batchNo: purchase.batchNo,
    approval: { status: "PENDING" }, ...(id ? { id: { not: id } } : {}),
  }, select: { id: true } });
  if (duplicate) fail(409, "This medicine and batch already have a pending purchase.");
  const legacy = await tx.stockBatch.findFirst({ where: {
    medicineId: purchase.medicineId, batchNumber: { equals: purchase.batchNo, mode: "insensitive" },
    approvalStatus: "PENDING",
  }, select: { id: true } });
  if (legacy) fail(409, "This medicine and batch already have a pending legacy request.");
}

export async function submitStockIntake(actor: StockActor, source: StockSource, body: unknown,
  idempotencyKey: unknown, correctedFromId?: string) {
  actorAllowed(actor);
  const key = validate(keySchema, idempotencyKey);
  return transaction(tx => submitPurchase(tx, actor, source, body, key, correctedFromId));
}

export async function submitStockIntakeCsv(actor: StockActor, rows: { body: unknown; rowNumber: number }[]) {
  actorAllowed(actor);
  return transaction(async tx => {
    for (const row of rows) {
      // Stable row data, excluding the inferred submission date, is the upload's retry identifier.
      const body = validate(formSchema, row.body);
      const key = digest(["CSV_IMPORT", { ...body, purchaseDate: undefined }]);
      const existing = await tx.medicineInventory.findUnique({
        where: { intakeKey: digest(["CSV_IMPORT", key]) }, select: { id: true },
      });
      if (existing) continue;
      try {
        await submitPurchase(tx, actor, "CSV_IMPORT", body, key);
      } catch (error) {
        if (error instanceof StockIntakeError) fail(error.status, `CSV row ${row.rowNumber}: ${error.message}`);
        throw error;
      }
    }
    return rows.length;
  }, 60_000);
}

async function submitPurchase(tx: Transaction, actor: StockActor, source: StockSource, body: unknown,
  key: string, correctedFromId?: string) {
  const intakeKey = digest([source === "CSV_IMPORT" && !correctedFromId ? source : actor.id, key]);
  const form = specification(validate(formSchema, body));
  const intakePayloadHash = digest([source, correctedFromId ?? null, form]);
  const existing = await tx.medicineInventory.findUnique({ where: { intakeKey }, include: purchaseInclude });
  if (existing) {
    if (existing.intakePayloadHash !== intakePayloadHash) fail(409, "This submission key was used for a different purchase.");
    return existing;
  }
  validateDatesAndQuantity(form);

  if (correctedFromId) {
    const previous = await tx.medicineInventory.findUnique({ where: { id: correctedFromId }, include: purchaseInclude });
    if (!previous || !previous.approval || previous.approval.requestedById !== actor.id) fail(404, "Purchase was not found.");
    if (previous.approval.status !== "REJECTED" || previous.source !== source || previous.medicineId !== form.medicineId) {
      fail(409, "Only your own rejected purchase can be corrected for the same medicine.");
    }
    if (await tx.medicineInventory.findUnique({ where: { correctedFromId }, select: { id: true } })) {
      fail(409, "This purchase already has a correction.");
    }
  }

  const { medicine, isNew } = await resolveMedicine(tx, form);
  const purchase = purchaseData(form, medicine);
  await ensureUniquePending(tx, purchase);
  const max = await tx.medicineInventory.aggregate({ _max: { sNo: true } });
  const request = await tx.approvalRequest.create({ data: {
    type: "INVENTORY_ADD", requestedById: actor.id, details: approvalDetails(form, medicine, purchase, source, isNew),
  } });
  const entry = await tx.medicineInventory.create({ data: {
    ...purchase, source, correctedFromId, intakeKey, intakePayloadHash,
    sNo: (max._max.sNo ?? 0) + 1, approvalId: request.id,
  }, include: purchaseInclude });
  await saveRevision(tx, actor, request.id, 0, correctedFromId ? "RESUBMITTED" : "SUBMITTED", request.details);
  await notifyAdmins(tx, actor, request, purchase, source, correctedFromId ? "RESUBMITTED" : "SUBMITTED");
  await audit(tx, actor, "STOCK_REQUEST_SUBMITTED", {
    approvalId: request.id, purchaseId: entry.id, medicineId: medicine.id,
    source, correctedFromId, quantity: purchase.qtyPurchased, batchNumber: purchase.batchNo,
  });
  return entry;
}

export async function editStockIntake(actor: StockActor, purchaseId: string, body: unknown, revision: unknown) {
  actorAllowed(actor);
  const expectedRevision = validate(revisionSchema, revision);
  const form = validateDatesAndQuantity(specification(validate(formSchema, body)));
  return transaction(async tx => {
    const existing = await tx.medicineInventory.findUnique({ where: { id: purchaseId }, include: purchaseInclude });
    if (!existing) fail(404, "Purchase was not found.");
    const approval = existing.approval;
    if (!approval) fail(409, "Historical purchase records require reconciliation before any correction.");
    if (approval.requestedById !== actor.id) fail(403, "Only the submitter can edit this purchase.");
    if (approval.status !== "PENDING" || approval.revision !== expectedRevision) {
      fail(409, "This purchase is no longer pending or has changed. Refresh before editing.");
    }

    const source = validate(z.enum(stockSources), existing.source);
    const currentMedicine = existing.medicineId && await tx.medicine.findUnique({ where: { id: existing.medicineId } });
    if (!currentMedicine) fail(409, "The purchase has no linked medicine.");
    const snapshot = JSON.parse(approval.details) as IntakeSnapshot;
    const medicine = snapshot.isNew
      ? await correctedCatalog(tx, currentMedicine, purchaseId, snapshot)
      : (await resolveMedicine(tx, { ...form, medicineId: currentMedicine.id })).medicine;
    const packagingUnchanged = form.pkgPacks === existing.pkgPacks && form.nosPerPack === existing.nosPerPack;
    const purchase = purchaseData(form, medicine, packagingUnchanged ? existing.qtyPurchased : undefined);
    await ensureUniquePending(tx, purchase, purchaseId);
    const details = approvalDetails(form, medicine, purchase, source, snapshot.isNew === true);
    const updated = await tx.approvalRequest.update({
      where: { id: approval.id }, data: { details, revision: { increment: 1 } },
    });
    const entry = await tx.medicineInventory.update({ where: { id: purchaseId }, data: purchase, include: purchaseInclude });
    await saveRevision(tx, actor, approval.id, updated.revision, "PHARMACIST_EDIT", details, approval.details);
    await notifyAdmins(tx, actor, approval, purchase, source, `EDITED_${updated.revision}`);
    await audit(tx, actor, "STOCK_REQUEST_EDITED", { approvalId: approval.id, purchaseId, before: JSON.parse(approval.details),
      after: JSON.parse(details), revision: updated.revision });
    return entry;
  });
}

export async function cancelStockIntake(actor: StockActor, purchaseId: string, revision: unknown) {
  actorAllowed(actor);
  return transaction(async tx => {
    const purchase = await tx.medicineInventory.findUnique({ where: { id: purchaseId }, include: purchaseInclude });
    if (!purchase) fail(404, "Purchase was not found.");
    if (!purchase.approval) fail(409, "Historical purchase records are retained for reconciliation.");
    if (purchase.approval.requestedById !== actor.id) fail(403, "Only the submitter can cancel this purchase.");
    return finishDecision(tx, actor, purchase.approval, "CANCELLED", revision);
  });
}

const catalogFields = ["itemName", "genericName", "category", "itemType", "formPotencySpec"] as const;

async function assertStagedCatalog(tx: Transaction, medicineId: string, purchaseId: string) {
  const exclusive = await tx.medicine.findFirst({ where: {
    id: medicineId, batches: { none: {} }, saleItems: { none: {} }, returnItems: { none: {} },
    purchases: { every: { id: purchaseId } },
  }, select: { id: true } });
  if (!exclusive) fail(409, "This catalog entry is shared. Only the purchase and batch information may be corrected.");
}

async function correctedCatalog(tx: Transaction, medicine: Medicine, purchaseId: string, snapshot: IntakeSnapshot): Promise<CatalogDetails> {
  if (!snapshot.isNew) return medicine;
  const proposed = {
    ...medicine,
    name: snapshot.medicineName ?? medicine.name,
    genericName: String(snapshot.genericName ?? medicine.genericName),
    category: String(snapshot.category ?? medicine.category),
    itemType: String(snapshot.itemType ?? medicine.itemType),
    formPotencySpec: String(snapshot.formPotencySpec ?? medicine.formPotencySpec ?? ""),
  };
  if (proposed.name === medicine.name && proposed.genericName === medicine.genericName &&
      proposed.category === medicine.category && proposed.itemType === medicine.itemType &&
      proposed.formPotencySpec === medicine.formPotencySpec) return medicine;
  await assertStagedCatalog(tx, medicine.id, purchaseId);
  const intakeIdentity = itemIdentity(proposed.name, proposed.genericName, proposed.itemType, proposed.formPotencySpec);
  const duplicate = await tx.medicine.findUnique({ where: { intakeIdentity }, select: { id: true } });
  if (duplicate && duplicate.id !== medicine.id) fail(409, "The corrected medicine already exists in the catalog.");
  if (await matchingCatalog(tx, proposed.name, proposed.genericName, proposed.itemType, proposed.formPotencySpec, medicine.id)) {
    fail(409, "The corrected medicine already exists in the catalog.");
  }
  return proposed;
}

async function saveAdminCorrections(tx: Transaction, actor: StockActor, request: ApprovalRequest,
  current: PurchaseWithMedicine, input: unknown, adjustmentReason: unknown) {
  if (!current.medicine) fail(409, "The purchase has no linked medicine.");
  const patch = validate(correctionSchema, input);
  const { receivedQuantity, ...fields } = patch;
  const reason = validate(reasonSchema, adjustmentReason);
  const snapshot = JSON.parse(request.details) as IntakeSnapshot;
  const before = fieldsFromSnapshot(snapshot);
  const form = validateDatesAndQuantity(specification(validate(formSchema, { ...before, ...fields })));
  const hasCatalogChange = catalogFields.some(field => (form[field] ?? "") !== before[field]) ||
    (["dosageForm", "strength", "specification"] as const).some(field => (form[field] ?? "") !== before[field]);
  if (!snapshot.isNew && (hasCatalogChange || String(form.threshold ?? "") !== before.threshold)) {
    fail(409, "Catalog information for an existing medicine is read-only during receiving.");
  }
  if (snapshot.isNew && (!form.itemName || !form.genericName || !form.category || !form.itemType || !form.formPotencySpec)) {
    fail(400, "Name, generic name, category, item type and specification are required.");
  }

  const proposed = snapshot.isNew ? await correctedCatalog(tx, current.medicine, current.id, {
    ...snapshot, medicineName: form.itemName, genericName: form.genericName, category: form.category,
    itemType: form.itemType, formPotencySpec: form.formPotencySpec,
  }) : { ...current.medicine, formPotencySpec: current.formPotencySpec };
  const packagingChanged = form.pkgPacks !== current.pkgPacks || form.nosPerPack !== current.nosPerPack;
  const quantity = receivedQuantity ?? (packagingChanged ? form.pkgPacks * form.nosPerPack : current.qtyPurchased);
  const purchase = purchaseData(form, proposed, quantity);
  const source = validate(z.enum(stockSources), current.source);
  const details = approvalDetails(form, proposed, purchase, source, snapshot.isNew === true);
  const after = fieldsFromSnapshot(JSON.parse(details));
  if (!Object.keys(after).some(key => after[key as keyof typeof after] !== before[key as keyof typeof before]) &&
      quantity === current.qtyPurchased) fail(400, "No changes to save. Use Approve to confirm the submitted information.");

  await ensureUniquePending(tx, purchase, current.id);
  const updated = await tx.approvalRequest.update({ where: { id: request.id },
    data: { details, revision: { increment: 1 } },
  });
  const revisedPurchase = await tx.medicineInventory.update({ where: { id: current.id }, data: purchase, include: { medicine: true } });
  await saveRevision(tx, actor, request.id, updated.revision, "ADMIN_EDIT", details, request.details, reason, digest([patch, reason]));
  await audit(tx, actor, "STOCK_REQUEST_ADMIN_EDITED", {
    approvalId: request.id, purchaseId: current.id, revision: updated.revision,
    before: snapshot, after: JSON.parse(details), reason, modifiedById: actor.id,
  });
  return { request: updated, purchase: revisedPurchase };
}

export async function editStockIntakeAsAdmin(actor: StockActor, id: string, revision: unknown, corrections: unknown, reason: unknown) {
  if (actor.role !== "ADMIN") fail(403, "Only administrators can revise stock during receiving.");
  const expectedRevision = validate(revisionSchema, revision);
  return transaction(async tx => {
    const request = await tx.approvalRequest.findUnique({ where: { id }, include: { purchase: { include: { medicine: true } } } });
    if (!request || request.type !== "INVENTORY_ADD") fail(404, "Stock approval request not found.");
    if (request.status !== "PENDING" || request.revision !== expectedRevision) {
      fail(409, "This request has already been decided or changed. Refresh the details before continuing.");
    }
    if (!request.purchase) fail(409, "This legacy request requires reconciliation before it can be edited.");
    return (await saveAdminCorrections(tx, actor, request, request.purchase, corrections, reason)).request;
  });
}

async function activatePurchase(tx: Transaction, purchase: PurchaseWithMedicine, details: IntakeSnapshot) {
  if (!purchase.medicine) fail(409, "The purchase has no linked medicine.");
  const medicine = await correctedCatalog(tx, purchase.medicine, purchase.id, details);
  const qty = purchase.qtyPurchased;
  const existing = await tx.stockBatch.findMany({ where: {
    medicineId: medicine.id, batchNumber: { equals: purchase.batchNo, mode: "insensitive" },
    approvalStatus: "APPROVED",
  }, take: 2 });
  if (existing.length > 1) fail(409, "Multiple catalog batches match. Reconcile them before approval.");
  const current = existing[0];
  const batchData = {
    medicineId: medicine.id, batchNumber: purchase.batchNo, quantity: qty,
    purchasePrice: purchase.perUnitCost, sellingPrice: purchase.perUnitSelling, perOff: purchase.perOff,
    mfgDate: purchase.mfgDate, expiryDate: purchase.expiryDate, approvalStatus: "APPROVED" as const,
  };
  if (current && (current.expiryDate.getTime() !== purchase.expiryDate.getTime() ||
    current.mfgDate?.getTime() !== purchase.mfgDate?.getTime() ||
    current.purchasePrice !== batchData.purchasePrice || current.sellingPrice !== batchData.sellingPrice ||
    current.perOff !== batchData.perOff)) {
    fail(409, "The existing batch has different dates or prices. Reconcile the batch before approving.");
  }
  if (current && current.quantity > 2_147_483_647 - qty) fail(409, "The combined batch quantity is too large.");
  const batch = current
    ? await tx.stockBatch.update({ where: { id: current.id }, data: { quantity: { increment: qty } } })
    : await tx.stockBatch.create({ data: batchData });
  if (details.isNew) {
    // A second purchase can use the staged medicine while this receipt is pending.
    // Shared catalog defaults remain under catalog management.
    const shared = await tx.medicineInventory.findFirst({ where: { medicineId: medicine.id, id: { not: purchase.id } }, select: { id: true } });
    if (!shared) {
      await tx.medicine.update({ where: { id: medicine.id }, data: {
        name: medicine.name, genericName: medicine.genericName, category: medicine.category, itemType: medicine.itemType,
        formPotencySpec: purchase.formPotencySpec,
        intakeIdentity: itemIdentity(medicine.name, medicine.genericName, medicine.itemType, purchase.formPotencySpec),
        threshold: purchase.threshold, perOff: purchase.perOff,
      } });
    }
  }
  await tx.medicineInventory.update({ where: { id: purchase.id }, data: { stockBatchId: batch.id } });
  return batch.id;
}

async function finishDecision(tx: Transaction, actor: StockActor, request: {
  id: string; status: string; requestedById: string; revision: number; details: string;
}, status: Decision, revision: unknown, comment?: string, receipt?: z.infer<typeof receivingSchema>, stockBatchId?: string, adminCorrected = false) {
  if (request.status === status) return tx.approvalRequest.findUniqueOrThrow({ where: { id: request.id } });
  if (request.status !== "PENDING" || request.revision !== validate(revisionSchema, revision)) {
    fail(409, "This request has already been decided or changed. Refresh the details before continuing.");
  }
  const decidedAt = new Date();
  const updated = await tx.approvalRequest.update({ where: { id: request.id }, data: {
    status, comment, decidedAt, decidedById: actor.id, ...(receipt ? { receiving: receipt } : {}),
  } });
  const details = JSON.parse(request.details);
  if (request.requestedById !== actor.id) {
    await tx.stockNotification.create({ data: {
      approvalId: request.id, recipientId: request.requestedById, kind: adminCorrected ? "APPROVED_WITH_CORRECTIONS" : status,
      message: `${details.medicineName || "Stock request"} · ${adminCorrected ? "approved with Admin corrections" : status.toLowerCase()}${comment ? ` · ${comment}` : ""}`,
    } });
  }
  await audit(tx, actor, auditActions[status], { approvalId: request.id, stockBatchId, status, receipt, comment, revision });
  return updated;
}

export async function decideStockIntake(actor: StockActor, id: string, status: Decision, input: {
  revision?: unknown; receiving?: unknown; comment?: unknown; modifiedData?: unknown;
  corrections?: unknown; adjustmentReason?: unknown;
}) {
  if (actor.role !== "ADMIN") fail(403, "Only administrators can decide a stock intake request.");
  if (input.modifiedData !== undefined || (status !== "APPROVED" && input.corrections !== undefined)) {
    fail(400, "Use the receiving correction fields to edit this request.");
  }
  const comment = validate(z.string().trim().max(500).optional(), input.comment);
  if (status === "REJECTED" && !comment) fail(400, "A rejection reason is required.");
  return transaction(async tx => {
    const request = await tx.approvalRequest.findUnique({ where: { id }, include: {
      purchase: { include: { medicine: true } },
    } });
    if (!request || request.type !== "INVENTORY_ADD") fail(404, "Stock approval request not found.");
    const expectedRevision = validate(revisionSchema, input.revision);
    if (request.status === status) {
      if (input.corrections !== undefined) {
        const replay = await tx.stockIntakeRevision.findUnique({
          where: { approvalId_revision: { approvalId: id, revision: expectedRevision + 1 } },
          select: { inputHash: true },
        });
        const inputHash = digest([validate(correctionSchema, input.corrections), validate(reasonSchema, input.adjustmentReason)]);
        if (request.revision !== expectedRevision + 1 || replay?.inputHash !== inputHash) {
          fail(409, "The approval was already finalized with different information.");
        }
      } else if (request.revision !== expectedRevision) {
        fail(409, "The approval was finalized at a different revision.");
      }
      return tx.approvalRequest.findUniqueOrThrow({ where: { id } });
    }
    if (request.status !== "PENDING" || request.revision !== expectedRevision) {
      fail(409, "This request has already been decided or changed. Refresh the details before continuing.");
    }
    let finalRequest = request as ApprovalRequest;
    let purchase = request.purchase;
    if (input.corrections !== undefined) {
      if (!purchase) fail(409, "This legacy request requires reconciliation before it can be edited.");
      ({ request: finalRequest, purchase } = await saveAdminCorrections(tx, actor, request, purchase, input.corrections, input.adjustmentReason));
    }
    const details = JSON.parse(finalRequest.details);
    const legacyBatch = !purchase && typeof details.batchId === "string"
      ? await tx.stockBatch.findUnique({ where: { id: details.batchId } }) : null;
    if (!purchase && (!legacyBatch || legacyBatch.approvalStatus !== "PENDING" ||
        legacyBatch.medicineId !== details.medicineId)) {
      fail(409, "The legacy request has no matching pending batch and requires reconciliation.");
    }

    let receipt: z.infer<typeof receivingSchema> | undefined;
    let stockBatchId: string | undefined;
    if (status === "APPROVED") {
      const quantity = purchase?.qtyPurchased ?? legacyBatch!.quantity;
      const expiry = purchase?.expiryDate ?? legacyBatch!.expiryDate;
      receipt = validate(receivingSchema, input.receiving);
      if (quantity !== receipt.confirmedQuantity) fail(409, "Received quantity differs from the final purchase quantity. Revise it or reject the request.");
      if (expiry < sellableStock().expiryDate.gte) fail(409, "Expired stock cannot be approved.");
      if (purchase) stockBatchId = await activatePurchase(tx, purchase, details);
      if (legacyBatch) {
        const duplicate = await tx.stockBatch.findFirst({ where: { medicineId: legacyBatch.medicineId,
          batchNumber: { equals: legacyBatch.batchNumber, mode: "insensitive" }, approvalStatus: "APPROVED" } });
        if (duplicate) fail(409, "This legacy batch already exists in approved stock. Reconcile it before approval.");
        if (quantity !== details.quantity || legacyBatch.batchNumber !== details.batchNumber ||
            expiry.getTime() !== new Date(details.expiryDate).getTime() ||
            legacyBatch.purchasePrice !== details.purchasePrice || legacyBatch.sellingPrice !== details.sellingPrice) {
          fail(409, "The legacy request and pending batch differ. Reconcile them before approval.");
        }
        const threshold = number(0, 2_147_483_647, true).safeParse(details.threshold ?? details.newThreshold);
        await tx.medicine.update({ where: { id: legacyBatch.medicineId }, data: {
          perOff: legacyBatch.perOff, ...(threshold.success ? { threshold: threshold.data } : {}),
        } });
      }
    }
    if (legacyBatch) {
      await tx.stockBatch.update({ where: { id: legacyBatch.id }, data: { approvalStatus: status } });
      stockBatchId = legacyBatch.id;
    }
    const adminCorrected = status === "APPROVED" && Boolean(await tx.stockIntakeRevision.findFirst({
      where: { approvalId: id, action: "ADMIN_EDIT" }, select: { id: true },
    }));
    return finishDecision(tx, actor, finalRequest, status, finalRequest.revision, comment, receipt, stockBatchId, adminCorrected);
  });
}
