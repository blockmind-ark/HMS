import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { sellableStock } from "./availability";
import type { IntakeSnapshot } from "./intake-fields";
import { StockIntakeError, type StockActor } from "./stock-intake";

const userName = { select: { name: true } } as const;
const approvalInfo = {
  id: true, details: true, status: true, revision: true, comment: true, createdAt: true,
  requestedById: true, requestedBy: userName, decidedAt: true, decidedBy: userName, receiving: true,
} as const;
const noUser = { name: "Staff" };

function snapshot(value: string): IntakeSnapshot {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function summarize(item: Prisma.ApprovalRequestGetPayload<{ select: typeof approvalInfo }>) {
  const { details, requestedById, ...rest } = item;
  return { ...rest, requestedById, details: snapshot(details) };
}

export async function stockIntakeHistory(actor: StockActor, id: string) {
  return prisma.$transaction(async tx => {
    const current = await tx.approvalRequest.findFirst({
      where: { id, type: "INVENTORY_ADD", ...(actor.role === "ADMIN" ? {} : { requestedById: actor.id }) },
      select: {
        ...approvalInfo,
        purchase: { select: {
          id: true, correctedFromId: true, medicineId: true,
          correctedBy: { select: { approval: { select: { id: true, status: true } } } },
        } },
        stockRevisions: { orderBy: { revision: "asc" }, select: {
          revision: true, action: true, actor: userName, reason: true, before: true, after: true, createdAt: true,
        } },
      },
    });
    if (!current) throw new StockIntakeError(404, "Stock request not found.");

    const { purchase, stockRevisions, ...approval } = current;
    const details = snapshot(approval.details);
    const firstTracked = stockRevisions[0]?.revision ?? current.revision + 1;
    const legacyEdits = firstTracked > 0 && current.revision > 0
      ? await tx.auditLog.findMany({
          where: { action: "STOCK_REQUEST_EDITED", details: { contains: `"approvalId":${JSON.stringify(id)}` } },
          orderBy: { createdAt: "asc" }, select: { details: true, user: userName, createdAt: true },
        }) : [];
    const revisions = [
      ...legacyEdits.flatMap(log => {
        try {
          const entry = JSON.parse(log.details);
          if (!Number.isInteger(entry.revision) || entry.revision >= firstTracked) return [];
          return [{
            revision: Number(entry.revision), action: "PHARMACIST_EDIT", actor: log.user ?? noUser, reason: null,
            before: entry.before as IntakeSnapshot, after: entry.after as IntakeSnapshot, createdAt: log.createdAt,
          }];
        } catch {
          return [];
        }
      }),
      ...stockRevisions,
    ];
    const original = (revisions[0]?.before ?? revisions[0]?.after ?? details) as IntakeSnapshot;
    const mostRecentSubmission = (revisions.findLast(revision => revision.action !== "ADMIN_EDIT")?.after ?? original) as IntakeSnapshot;

    const previousRequests: ReturnType<typeof summarize>[] = [];
    let previousId = purchase?.correctedFromId;
    while (previousId) {
      const previous = await tx.medicineInventory.findUnique({ where: { id: previousId }, select: {
        correctedFromId: true, approval: { select: approvalInfo },
      } });
      if (!previous?.approval || previous.approval.requestedById !== current.requestedById) break;
      previousRequests.push(summarize(previous.approval));
      previousId = previous.correctedFromId;
    }

    const medicineId = purchase?.medicineId ?? details.medicineId;
    const medicine = medicineId ? await tx.medicine.findUnique({ where: { id: medicineId },
      select: { id: true, _count: { select: { purchases: true, batches: true, saleItems: true, returnItems: true } } },
    }) : null;
    const available = medicineId ? await tx.stockBatch.aggregate({
      where: { ...sellableStock(), medicineId }, _sum: { quantity: true },
    }) : null;
    const canEditCatalog = Boolean(details.isNew && medicine && medicine._count.purchases === 1 &&
      !medicine._count.batches && !medicine._count.saleItems && !medicine._count.returnItems);

    return {
      ...summarize(approval), purchaseId: purchase?.id, successor: purchase?.correctedBy?.approval,
      original, mostRecentSubmission, revisions, previousRequests, resubmissionCount: previousRequests.length,
      currentStock: available?._sum.quantity ?? 0, canEditCatalog,
    };
  }, { isolationLevel: "RepeatableRead" });
}

export type StockIntakeHistory = Awaited<ReturnType<typeof stockIntakeHistory>>;
