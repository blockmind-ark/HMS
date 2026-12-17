import { NextRequest, NextResponse } from "next/server";

import { z } from "zod";
import { getStockSession } from "@/lib/pharmacy/stock-session";
import { prisma } from "@/lib/prisma";
import { cancelStockIntake, editStockIntake, stockSources, submitStockIntake } from "@/lib/pharmacy/stock-intake";
import { intakeResponse, stockError } from "@/lib/pharmacy/intake-response";

type Context = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Context) {
  const user = (await getStockSession(req))?.user;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    const body = await req.json();
    const entry = await editStockIntake(user, id, body, body?.revision);
    return NextResponse.json({ success: true, medicine: intakeResponse(entry) });
  } catch (error) {
    return stockError(error);
  }
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const user = (await getStockSession(req))?.user;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    const { revision } = await req.json();
    const approval = await cancelStockIntake(user, id, revision);
    return NextResponse.json({ success: true, approvalStatus: approval.status });
  } catch (error) {
    return stockError(error);
  }
}

export async function POST(req: NextRequest, { params }: Context) {
  const user = (await getStockSession(req))?.user;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    const previous = await prisma.medicineInventory.findFirst({
      where: { id, approval: { requestedById: user.id } }, select: { source: true, medicineId: true },
    });
    const source = z.enum(stockSources).safeParse(previous?.source);
    if (!source.success || !previous?.medicineId) return NextResponse.json({ error: "Purchase was not found." }, { status: 404 });
    const entry = await submitStockIntake(user, source.data, { ...await req.json(), medicineId: previous.medicineId },
      req.headers.get("Idempotency-Key"), id);
    return NextResponse.json({ success: true, medicine: intakeResponse(entry) });
  } catch (error) {
    return stockError(error);
  }
}
