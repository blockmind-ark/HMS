import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import type { Role } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { decideStockIntake, lockStockIntake, submitStockIntake, type StockSource } from "../src/lib/pharmacy/stock-intake";
import { pharmacyDate, sellableStock } from "../src/lib/pharmacy/availability";

const dataset = "HMS-PHARMACY-QA-V1";
const accountIds = ["ADMIN", "PHARMACIST", "RECEPTIONIST", "DOCTOR"].map(role => `${dataset}-${role}`);
const doctorId = `${dataset}-DOCTOR-PROFILE`;
const patientNames = [
  "Muhammad Ahmed", "Ayesha Khan", "Muhammad Bilal", "Fatima Malik", "Usman Ali",
  "Zainab Hassan", "Abdul Rehman", "Maryam Iqbal", "Hamza Shah", "Sana Tariq",
];
const formulary = [
  ["Analgesics", "Relief", ["Paracetamol", "Ibuprofen", "Naproxen", "Diclofenac", "Mefenamic acid"]],
  ["Antibiotics", "Shield", ["Amoxicillin", "Azithromycin", "Cefixime", "Cephalexin", "Doxycycline"]],
  ["Antipyretics", "Fever", ["Paracetamol", "Ibuprofen", "Paracetamol", "Ibuprofen", "Paracetamol"]],
  ["Antihistamines", "Allergy", ["Cetirizine", "Loratadine", "Fexofenadine", "Levocetirizine", "Desloratadine"]],
  ["Gastrointestinal", "Gastro", ["Omeprazole", "Pantoprazole", "Famotidine", "Domperidone", "Loperamide"]],
  ["Vitamins and supplements", "Daily", ["Vitamin C", "Vitamin D3", "Folic acid", "Cyanocobalamin", "Zinc"]],
  ["Diabetes", "Glucose", ["Metformin", "Glimepiride", "Gliclazide", "Sitagliptin", "Empagliflozin"]],
  ["Cardiovascular", "Cardio", ["Amlodipine", "Losartan", "Atenolol", "Valsartan", "Atorvastatin"]],
  ["Respiratory", "Breathe", ["Salbutamol", "Budesonide", "Montelukast", "Ipratropium", "Acetylcysteine"]],
  ["Dermatological", "Skin", ["Clotrimazole", "Miconazole", "Terbinafine", "Hydrocortisone", "Calamine"]],
] as const;

const scenarios = formulary.flatMap(([category, brand, generics], group) => generics.map((genericName, variant) => {
  const ordinal = group * 5 + variant + 1;
  const number = String(ordinal).padStart(2, "0");
  const form = group === 9 ? "Topical pack" : group === 8 && variant < 2 ? "Inhaler" : "Tablet or capsule";
  // QA catalog strengths are fixture labels, not dosage or treatment data.
  const formPotencySpec = `${form} · QA strength ${variant + 1}`;
  return { ordinal, itemName: `${dataset} ${number} ${brand}`, genericName, category, formPotencySpec,
    batchNo: `${dataset}-LOT-${number}` };
}));

function requireQaDatabase() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  const host = url.searchParams.get("host") ?? url.hostname;
  const allowedSocket = host === "/tmp/hms-pharmacy-qa";
  const allowedTcp = host === "127.0.0.1" || host === "localhost";
  if (process.env.HMS_PHARMACY_QA !== dataset || url.protocol !== "postgresql:" ||
      (!allowedSocket && !allowedTcp) || url.username !== "hms_pharmacy_qa" ||
      !["/hms_pharmacy_qa", "/hms_pharmacy_qa_test"].includes(url.pathname)) {
    throw new Error("The dedicated local pharmacy QA database is required.");
  }
}

async function seed() {
  const password = process.env.HMS_PHARMACY_QA_PASSWORD;
  if (!password || password.length < 16) throw new Error("Set HMS_PHARMACY_QA_PASSWORD to a dedicated QA password of at least 16 characters.");
  const passwordHash = await bcrypt.hash(password, 12);
  const users = await Promise.all(accountIds.map(id => {
    const role = id.slice(dataset.length + 1) as Role;
    return prisma.user.upsert({ where: { id }, create: {
      id, role, name: `Synthetic QA ${role}`, email: `pharmacy-qa-${role.toLowerCase()}@example.invalid`, password: passwordHash,
    }, update: {} });
  }));
  const admin = users[0], pharmacist = users[1], doctorUser = users[3];
  await prisma.doctor.upsert({ where: { id: doctorId }, create: {
    id: doctorId, userId: doctorUser.id, name: "Dr. Synthetic QA", specialization: "General Practice",
  }, update: {} });
  for (let index = 0; index < patientNames.length; index++) {
    const id = `${dataset}-PATIENT-${index + 1}`;
    await prisma.patient.upsert({ where: { id }, create: {
      id, patientUid: id, name: `${patientNames[index]} (QA)`, phone: `000000000${String(index + 1).padStart(2, "0")}`,
      age: 19 + index * 4, gender: index % 2 === 0 ? "MALE" : "FEMALE",
    }, update: {} });
    await prisma.visit.upsert({ where: { id: `${id}-VISIT` }, create: {
      id: `${id}-VISIT`, patientId: id, doctorId, serviceType: "Consultation", fee: 0,
    }, update: {} });
  }

  const today = pharmacyDate();
  const expiry = new Date(today);
  expiry.setUTCFullYear(expiry.getUTCFullYear() + 3);
  for (const item of scenarios) {
    const { ordinal, itemName, genericName, category, formPotencySpec, batchNo } = item;
    if (ordinal >= 36 && ordinal <= 40) {
      const id = `${dataset}-ZERO-${ordinal}`;
      await prisma.medicine.upsert({ where: { id }, update: {}, create: {
        id, name: itemName, genericName, category, formPotencySpec, threshold: 10,
      } });
      continue;
    }
    const quantity = ordinal <= 25 ? 24 + ordinal : ordinal <= 35 ? ordinal - 25 : 12;
    const source: StockSource = ordinal === 41 || ordinal < 36 ? "PURCHASE_SHEET" : "STOCK_INTAKE";
    const existing = await prisma.medicineInventory.findFirst({ where: { batchNo, approval: { requestedById: pharmacist.id } },
      include: { approval: true } });
    const entry = existing ?? await submitStockIntake(pharmacist, source, {
      itemName, genericName, category, formPotencySpec, itemType: "MEDICINE",
      pkgPacks: quantity, nosPerPack: 1, perPackCost: 20 + ordinal, perUnitSelling: 30 + ordinal,
      batchNo, mfgDate: today, purchaseDate: today, expiryDate: expiry.toISOString().slice(0, 10),
      isCredit: ordinal % 2 === 0, threshold: 10, perOff: ordinal % 4 === 0 ? 5 : 0, supplierName: `${dataset} Supplier`,
    }, `${dataset}-purchase-${ordinal}`);

    if (entry.approval?.status === "PENDING" && ordinal <= 35) {
      await decideStockIntake(admin, entry.approval.id, "APPROVED", { revision: entry.approval.revision,
        receiving: { physicallyReceived: true, quantityMatches: true, batchAndExpiryVerified: true,
          purchaseReviewed: true, confirmedQuantity: quantity },
      });
    }
    if (entry.approval?.status === "PENDING" && ordinal >= 48) {
      await decideStockIntake(admin, entry.approval.id, "REJECTED", {
        revision: entry.approval.revision, comment: "Synthetic QA receipt discrepancy.",
      });
    }
  }
}

async function verify(expectBaseline: boolean) {
  const medicines = await prisma.medicine.findMany({ where: { name: { in: scenarios.map(item => item.itemName) } },
    include: { batches: { where: sellableStock() }, purchases: { include: { approval: true } } } });
  const stock = medicines.map(medicine => ({ ...medicine, available: medicine.batches.reduce((sum, batch) => sum + batch.quantity, 0) }));
  const counts = {
    patients: await prisma.patient.count({ where: { id: { in: patientNames.map((_, index) => `${dataset}-PATIENT-${index + 1}`) } } }),
    medicines: stock.length,
    normal: stock.filter(item => item.available > item.threshold).length,
    low: stock.filter(item => item.available > 0 && item.available <= item.threshold).length,
    zero: stock.filter(item => item.available === 0).length,
    preparedOutOfStock: stock.filter(item => item.id.startsWith(`${dataset}-ZERO-`) && !item.available).length,
    pending: stock.flatMap(item => item.purchases).filter(purchase => purchase.approval?.status === "PENDING").length,
    rejected: stock.flatMap(item => item.purchases).filter(purchase => purchase.approval?.status === "REJECTED").length,
    pos: stock.filter(item => item.available > 0).length,
  };
  if (expectBaseline) {
    assert.deepEqual(counts, { patients: 10, medicines: 50, normal: 25, low: 10, zero: 15, preparedOutOfStock: 5,
      pending: 7, rejected: 3, pos: 35 });
    assert.equal(stock.flatMap(item => item.purchases).filter(purchase => purchase.approval?.status === "APPROVED" && purchase.stockBatchId).length, 35);
    assert.equal(stock.filter(item => item.available > 0 && item.purchases.some(purchase => ["PENDING", "REJECTED"].includes(purchase.approval?.status ?? ""))).length, 0);
  }
  console.log(JSON.stringify({ dataset, ...counts }));
}

async function cleanup() {
  await prisma.$transaction(async tx => {
    await lockStockIntake(tx);
    const purchases = await tx.medicineInventory.findMany({ where: {
      batchNo: { in: scenarios.map(item => item.batchNo) }, approval: { requestedById: accountIds[1] },
    } });
    const purchaseIds = purchases.map(purchase => purchase.id);
    const approvalIds = purchases.flatMap(purchase => purchase.approvalId ? [purchase.approvalId] : []);
    const batches = purchases.flatMap(purchase => purchase.stockBatchId ? [purchase.stockBatchId] : []);
    const medicines = await tx.medicine.findMany({ where: { OR: [
      { id: { in: purchases.flatMap(purchase => purchase.medicineId ? [purchase.medicineId] : []) },
        name: { in: scenarios.map(item => item.itemName) } },
      { id: { in: [36, 37, 38, 39, 40].map(number => `${dataset}-ZERO-${number}`) } },
    ] }, select: { id: true } });
    await tx.stockNotification.deleteMany({ where: { approvalId: { in: approvalIds } } });
    await tx.stockIntakeRevision.deleteMany({ where: { approvalId: { in: approvalIds } } });
    await tx.medicineInventory.deleteMany({ where: { id: { in: purchaseIds } } });
    await tx.approvalRequest.deleteMany({ where: { id: { in: approvalIds } } });
    await tx.stockBatch.deleteMany({ where: { id: { in: batches }, batchNumber: { in: scenarios.map(item => item.batchNo) } } });
    await tx.medicine.deleteMany({ where: { id: { in: medicines.map(medicine => medicine.id) } } });
    const patientIds = patientNames.map((_, index) => `${dataset}-PATIENT-${index + 1}`);
    await tx.visit.deleteMany({ where: { id: { in: patientIds.map(id => `${id}-VISIT`) }, doctorId } });
    await tx.patient.deleteMany({ where: { id: { in: patientIds } } });
    await tx.doctor.deleteMany({ where: { id: doctorId, userId: accountIds[3] } });
    // Keep accounts and audit history. Foreign keys abort cleanup if any fixture has operational links.
  }, { timeout: 20_000 });
  console.log(`${dataset} fixtures removed. QA accounts and audit history retained.`);
}

async function main() {
  requireQaDatabase();
  const action = process.argv[2] ?? "seed";
  if (action === "cleanup") return cleanup();
  if (!["seed", "verify", "inspect"].includes(action)) throw new Error("Use seed, verify, inspect, or cleanup.");
  if (action === "seed") await seed();
  await verify(action !== "inspect");
}

main().catch(error => {
  const diagnostic = error instanceof assert.AssertionError ? "QA fixture counts differ from the baseline." :
    error instanceof Error && !("code" in error) ? error.message : "QA database operation failed or fixture has related activity.";
  console.error(diagnostic);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
