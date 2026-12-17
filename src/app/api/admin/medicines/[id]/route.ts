import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { lockStockIntake, StockIntakeError } from "@/lib/pharmacy/stock-intake";
import { stockError } from "@/lib/pharmacy/intake-response";

const settings = z.strictObject({
  perOff: z.number().min(0).max(100).optional(),
  sellingPrice: z.number().min(0).max(10_000_000).optional(),
  threshold: z.number().int().min(0).max(2_147_483_647).optional(),
  adjustment: z.object({
    batchId: z.string().min(1).max(160),
    observedQuantity: z.number().int().positive(),
    removeUnits: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
  }).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { id } = await params;
    const parsed = settings.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid pricing or stock adjustment. Use stock intake for additional units." }, { status: 400 });
    const { perOff, sellingPrice, threshold, adjustment } = parsed.data;
    const medicine = await prisma.$transaction(async tx => {
      await lockStockIntake(tx);
      const existing = await tx.medicine.findUnique({ where: { id } });
      if (!existing) throw new StockIntakeError(404, "Medicine not found.");
      if (adjustment) {
        const { batchId, observedQuantity, removeUnits, reason } = adjustment;
        if (removeUnits > observedQuantity) throw new StockIntakeError(400, "The adjustment exceeds batch quantity.");
        const result = await tx.stockBatch.updateMany({
          where: { id: batchId, medicineId: id, approvalStatus: "APPROVED", quantity: observedQuantity },
          data: { quantity: { decrement: removeUnits } },
        });
        if (result.count !== 1) throw new StockIntakeError(409, "Batch stock changed. Refresh and retry the adjustment.");
        await tx.auditLog.create({ data: {
          userId: session.user.id, action: "STOCK_ADJUSTMENT",
          details: JSON.stringify({ medicineId: id, batchId, before: observedQuantity, delta: -removeUnits, reason }),
        } });
      }
      if (perOff === undefined && sellingPrice === undefined && threshold === undefined) return existing;
      const updated = await tx.medicine.update({ where: { id }, data: { perOff, threshold } });
      if (perOff !== undefined || sellingPrice !== undefined) {
        await tx.stockBatch.updateMany({ where: { medicineId: id, approvalStatus: "APPROVED" }, data: { perOff, sellingPrice } });
      }
      await tx.auditLog.create({ data: {
        userId: session.user.id, action: "MEDICINE_UPDATED",
        details: JSON.stringify({ medicineId: id, perOff, sellingPrice, threshold }),
      } });
      return updated;
    }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
    return NextResponse.json({ success: true, medicine });
  } catch (error) {
    return stockError(error);
  }
}
