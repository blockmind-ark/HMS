import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { sellableStock } from "@/lib/pharmacy/availability";
import { recordAuditLog } from "@/lib/audit";

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || (session.user.role !== "PHARMACIST" && session.user.role !== "ADMIN")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { patientId, items, discount = 0 } = body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "Cart is empty" }, { status: 400 });
    }

    if (items.some((it: any) => !it || typeof it.batchId !== "string" || !it.batchId ||
      typeof it.medicineId !== "string" || !it.medicineId ||
      !Number.isSafeInteger(it.quantity) || it.quantity <= 0 || it.quantity > 2147483647 ||
      typeof it.unitPrice !== "number" || !Number.isFinite(it.unitPrice) || it.unitPrice < 0) ||
      !["number", "string"].includes(typeof discount) || String(discount).trim() === "" ||
      !Number.isFinite(Number(discount)) || Number(discount) < 0) {
      return NextResponse.json({ error: "Invalid checkout quantity, price or discount" }, { status: 400 });
    }

    if (new Set(items.map((it: any) => it.batchId)).size !== items.length) {
      return NextResponse.json({ error: "Duplicate stock batch in cart" }, { status: 400 });
    }
    // Verify patient if ID provided
    let patient = null;
    if (patientId) {
      patient = await prisma.patient.findUnique({ where: { id: patientId } });
      if (!patient) {
        return NextResponse.json({ error: "Linked patient not found" }, { status: 404 });
      }
    }

    // Calculate totals
    let rawSubtotal = 0;
    for (const item of items) {
      rawSubtotal += item.quantity * item.unitPrice;
    }
    if (!Number.isFinite(rawSubtotal)) return NextResponse.json({ error: "Invalid checkout total" }, { status: 400 });
    if (Number(discount) > rawSubtotal) {
      return NextResponse.json({ error: "Discount cannot exceed subtotal" }, { status: 400 });
    }
    const finalTotal = rawSubtotal - Number(discount);

    // Execute atomic transaction: deduct stock batches and record sale
    const saleResult = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(724001)::text`;
    // Generate unique sequential POS Sale Number: POS-YYYY-XXXX
    const currentYear = new Date().getFullYear();
    const totalSales = await tx.pharmacySale.count();
    let nextNum = totalSales + 1;
    let saleNumber = `POS-${currentYear}-${String(nextNum).padStart(4, "0")}`;

    let saleExists = await tx.pharmacySale.findUnique({ where: { saleNumber } });
    while (saleExists) {
      nextNum++;
      saleNumber = `POS-${currentYear}-${String(nextNum).padStart(4, "0")}`;
      saleExists = await tx.pharmacySale.findUnique({ where: { saleNumber } });
    }


      // Server-owned product pricing: reject modified client cart totals or discounts.
      let allowedGenericDiscount = 0;
      const availability = sellableStock();
      const batchCosts = new Map<string, number>();
      // 1. Deduct stock from batches & inventory tables
      for (const item of items) {
        const batch = await tx.stockBatch.findUnique({
          where: { id: item.batchId },
          include: { medicine: true },
        });

        if (!batch) {
          throw new Error(`Stock batch for ${item.medicineName} not found`);
        }

        if (batch.medicineId !== item.medicineId || batch.approvalStatus !== "APPROVED" || batch.expiryDate < availability.expiryDate.gte) {
          throw new Error("Invalid or unapproved stock batch");
        }
        batchCosts.set(batch.id, batch.purchasePrice);
        const perOff = batch.perOff ?? batch.medicine.perOff ?? 0;
        const expectedPrice = perOff > 0 ? Number((batch.sellingPrice * (1 - perOff / 100)).toFixed(2)) : batch.sellingPrice;
        if (!Number.isFinite(expectedPrice) || expectedPrice < 0 || Math.abs(expectedPrice - item.unitPrice) > 0.011 ||
            (item.itemType || "MEDICINE") !== batch.medicine.itemType) {
          throw new Error("Cart prices changed since loading inventory");
        }
        const m = batch.medicine;
        const isGeneric = m.itemType === "MEDICINE" &&
          (m.name.toLowerCase().includes(m.genericName.toLowerCase()) ||
           m.genericName.toLowerCase().includes(m.name.toLowerCase()) ||
           m.name.toLowerCase().split(" ")[0] === m.genericName.toLowerCase().split(" ")[0]);
        if (isGeneric) allowedGenericDiscount += item.quantity * expectedPrice * 0.05;
        if (batch.quantity < item.quantity) {
          throw new Error(
            `Insufficient stock for ${item.medicineName} (Available: ${batch.quantity}, Requested: ${item.quantity})`
          );
        }

        // Deduct from active batch
        const deducted = await tx.stockBatch.updateMany({
          where: { id: item.batchId, medicineId: item.medicineId, ...availability, sellingPrice: batch.sellingPrice, perOff: batch.perOff, quantity: { gte: item.quantity } },
          data: { quantity: { decrement: item.quantity } },
        });
        if (deducted.count !== 1) {
          throw new Error(`Insufficient stock for ${item.medicineName}; stock changed during checkout`);
        }
      }

      if (Number(discount) > Number(allowedGenericDiscount.toFixed(2)) + 0.011) {
        throw new Error("Discount exceeds permitted generic-medicine discount");
      }
      // 2. Create PharmacySale
      const newSale = await tx.pharmacySale.create({
        data: {
          saleNumber,
          patientId: patient ? patient.id : null,
          userId: session.user.id,
          totalAmount: finalTotal,
          discount: Number(discount),
          items: {
            create: items.map((it: any) => ({
              medicineId: it.medicineId,
              stockBatchId: it.batchId,
              unitCost: batchCosts.get(it.batchId),
              itemType: it.itemType || "MEDICINE",
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              totalPrice: it.quantity * it.unitPrice,
            })),
          },
        },
        include: {
          items: { include: { medicine: true } },
          patient: { select: { id: true, patientUid: true, name: true, phone: true, age: true, gender: true, cnic: true, createdAt: true, updatedAt: true } },
          user: { select: { id: true, name: true, email: true, role: true, createdAt: true, updatedAt: true } },
        },
      });

      return newSale;
    });

    const surgicalItemsCount = items.filter((it: any) => it.itemType === "SURGICAL").length;
    const medicineItemsCount = items.filter((it: any) => it.itemType !== "SURGICAL").length;

    await recordAuditLog({
      userId: session.user.id,
      action: "PHARMACY_SALE",
      details: `Completed dispensary POS sale ${saleResult.saleNumber} (Rs. ${saleResult.totalAmount.toFixed(
        2
      )}) with ${items.length} items (${medicineItemsCount} Medicines, ${surgicalItemsCount} Surgical/Supplies) ${
        patient
          ? `linked to patient ${patient.name} (${patient.patientUid})`
          : "for walk-in customer"
      }. Discount: Rs. ${saleResult.discount.toFixed(2)}.`,
    });

    return NextResponse.json({
      success: true,
      sale: saleResult,
    });
  } catch (error: any) {
    const stockConflict = /Insufficient stock|Invalid or unapproved stock batch|stock changed during checkout|Stock batch .* not found|Cart prices changed|Discount exceeds permitted/.test(String(error?.message || ""));
    if (stockConflict) {
      return NextResponse.json({ error: "Inventory or pricing changed. Refresh cart and try again." }, { status: 409 });
    }
    console.error("POS Checkout failed:", error?.code || "unknown error");
    return NextResponse.json({ error: "Failed to process pharmacy checkout" }, { status: 500 });
  }}
