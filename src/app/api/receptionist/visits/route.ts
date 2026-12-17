import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || !["ADMIN","RECEPTIONIST","PHARMACIST"].includes(session.user.role)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const visits = await prisma.visit.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      patient: { select: { id: true, patientUid: true, name: true, phone: true, age: true, gender: true, cnic: true, createdAt: true, updatedAt: true } },
      invoice: {
        include: { items: true, user: { select: { id: true, name: true, email: true, role: true, createdAt: true, updatedAt: true } } },
      },
    },
  });

  return NextResponse.json({ visits });
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (
    !session ||
    (session.user.role !== "RECEPTIONIST" &&
      session.user.role !== "PHARMACIST" &&
      session.user.role !== "ADMIN")
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { patientId, serviceType, fee, discount = 0, items, tokenId } = body;

    if (!patientId || !serviceType || fee === undefined) {
      return NextResponse.json(
        { error: "patientId, serviceType, and fee are required" },
        { status: 400 }
      );
    }

    const patient = await prisma.patient.findUnique({
      where: { id: patientId },
    });

    if (!patient) {
      return NextResponse.json({ error: "Patient not found" }, { status: 404 });
    }

    // Validate financial input before opening a transaction. Never allow NaN or
    // discounts larger than the amount charged.
    if ((typeof fee !== "number" && typeof fee !== "string") ||
        (typeof discount !== "number" && typeof discount !== "string") ||
        String(fee).trim() === "" || String(discount).trim() === "") {
      return NextResponse.json({ error: "Invalid fee or discount" }, { status: 400 });
    }
    const numericFee = Number(fee);
    const numericDiscount = Number(discount);
    if (!Number.isFinite(numericFee) || numericFee < 0 ||
        !Number.isFinite(numericDiscount) || numericDiscount < 0 ||
        numericDiscount > numericFee) {
      return NextResponse.json({ error: "Invalid fee or discount" }, { status: 400 });
    }
    const finalAmount = numericFee - numericDiscount;

    if (items != null && (!Array.isArray(items) || items.some((it: any) =>
      !it || !Number.isSafeInteger(Number(it.quantity)) || Number(it.quantity) <= 0 ||
      !Number.isFinite(Number(it.price)) || Number(it.price) < 0))) {
      return NextResponse.json({ error: "Invalid invoice line items" }, { status: 400 });
    }
    // Prepare line items
    const lineItems = items && Array.isArray(items) && items.length > 0
      ? items.map((it: any) => ({
          description: it.description || serviceType,
          quantity: it.quantity || 1,
          price: parseFloat(it.price) || numericFee,
        }))
      : [
          {
            description: serviceType,
            quantity: 1,
            price: numericFee,
          },
        ];

    // Transaction to create visit and linked invoice
    const result = await prisma.$transaction(async (tx) => {
      // Serialize invoice-number allocation across receptionist requests.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(724003)::text`;
      const currentYear = new Date().getFullYear();
      let nextNum = await tx.invoice.count() + 1;
      let invoiceNumber = `INV-${currentYear}-${String(nextNum).padStart(4, "0")}`;
      while (await tx.invoice.findUnique({ where: { invoiceNumber } })) {
        nextNum++;
        invoiceNumber = `INV-${currentYear}-${String(nextNum).padStart(4, "0")}`;
      }
      let resolvedDoctorId = body.doctorId || null;
      if (!resolvedDoctorId && tokenId) {
        const linkedToken = await tx.dailyTokenLog.findUnique({
          where: { id: tokenId },
          select: { doctorId: true },
        });
        resolvedDoctorId = linkedToken?.doctorId || null;
      }

      const visit = await tx.visit.create({
        data: {
          patientId,
          tokenId: tokenId || null,
          doctorId: resolvedDoctorId,
          serviceType,
          fee: numericFee,
        },
      });

      const invoice = await tx.invoice.create({
        data: {
          invoiceNumber,
          patientId,
          visitId: visit.id,
          tokenId: tokenId || null,
          userId: session.user.id,
          totalAmount: finalAmount,
          discount: numericDiscount,
          status: "PAID",
          items: {
            create: lineItems,
          },
        },
        include: {
          items: true,
          patient: { select: { id: true, patientUid: true, name: true, phone: true, age: true, gender: true, cnic: true, createdAt: true, updatedAt: true } },
          user: { select: { id: true, name: true, email: true, role: true, createdAt: true, updatedAt: true } },
          visit: true,
          token: true,
        },
      });

      return { visit, invoice };
    });

    await recordAuditLog({
      userId: session.user.id,
      action: "INVOICE_ISSUED",
      details: `Generated invoice ${result.invoice.invoiceNumber} (Rs. ${result.invoice.totalAmount.toFixed(
        2
      )}) for patient ${patient.name} (${patient.patientUid}) for service ${serviceType}.`,
    });

    return NextResponse.json({
      success: true,
      visit: result.visit,
      invoice: result.invoice,
    });
  } catch (error: any) {
    console.error("Visit/Invoice creation failed:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to issue visit invoice" },
      { status: 500 }
    );
  }
}

