import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { submitStockIntake } from "@/lib/pharmacy/stock-intake";
import { intakeResponse, stockError } from "@/lib/pharmacy/intake-response";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session || !["ADMIN", "PHARMACIST"].includes(session.user.role)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const [batches, unreceived] = await Promise.all([
    prisma.stockBatch.findMany({ include: { medicine: true, purchases: {
      take: 1, orderBy: { createdAt: "desc" }, select: {
        approval: { select: { createdAt: true, decidedAt: true } },
      },
    } }, orderBy: { createdAt: "desc" } }),
    prisma.medicineInventory.findMany({
      where: { stockBatchId: null, approvalId: { not: null } },
      include: { medicine: true, approval: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return NextResponse.json({ batches: [...unreceived.map(purchase => ({
    id: purchase.id, medicine: purchase.medicine, batchNumber: purchase.batchNo,
    quantity: purchase.qtyPurchased, sellingPrice: purchase.perUnitSelling, purchasePrice: purchase.perUnitCost,
    approvalStatus: purchase.approval?.status, expiryDate: purchase.expiryDate, createdAt: purchase.createdAt,
    decidedAt: purchase.approval?.decidedAt, rejectionReason: purchase.approval?.status === "REJECTED" ? purchase.approval.comment : null,
  })), ...batches.map(({ purchases, ...batch }) => ({
    ...batch, submittedAt: purchases[0]?.approval?.createdAt, decidedAt: purchases[0]?.approval?.decidedAt,
  }))] }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || !["ADMIN", "PHARMACIST"].includes(session.user.role)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json();
    const source = z.enum(["LOW_STOCK", "OUT_OF_STOCK", "STOCK_INTAKE"]).safeParse(body?.source ?? "STOCK_INTAKE");
    if (!source.success || (source.data !== "STOCK_INTAKE" && !body?.medicineId)) {
      return NextResponse.json({ error: "Select a catalog medicine and valid intake source." }, { status: 400 });
    }
    const entry = await submitStockIntake(session.user, source.data, body, req.headers.get("Idempotency-Key"));
    return NextResponse.json({
      success: true, medicine: intakeResponse(entry), approvalRequest: entry.approval,
      approvalStatus: entry.approval?.status,
    });
  } catch (error) {
    return stockError(error);
  }
}
