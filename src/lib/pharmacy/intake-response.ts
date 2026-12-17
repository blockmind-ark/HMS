import type { ApprovalRequest, MedicineInventory, StockBatch } from "@prisma/client";
import { NextResponse } from "next/server";
import { StockIntakeError } from "./stock-intake";

export function intakeResponse(entry: MedicineInventory & { approval: ApprovalRequest | null; stockBatch: StockBatch | null }) {
  const { approval, stockBatch, ...purchase } = entry;
  return {
    ...purchase, intakeKey: undefined, intakePayloadHash: undefined, approvalStatus: approval?.status ?? null, approvalId: approval?.id ?? null,
    submittedAt: approval?.createdAt ?? null, decidedAt: approval?.decidedAt ?? null,
    rejectionReason: approval?.status === "REJECTED" ? approval.comment : null,
    revision: approval?.revision, stockBatchId: stockBatch?.id ?? null,
  };
}

export function stockError(error: unknown) {
  if (error instanceof StockIntakeError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid request data." }, { status: 400 });
  console.error("Stock intake operation failed", error && typeof error === "object" && "code" in error ? error.code : "unknown");
  return NextResponse.json({ error: "Stock intake operation failed." }, { status: 500 });
}
