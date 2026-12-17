import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { doctorDispensationSelect, doctorPatientAssignment, doctorPatientSelect, doctorPortalJson, doctorVisitSelect } from "@/lib/doctor-portal";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session.user.role !== "DOCTOR" && session.user.role !== "ADMIN")) {
    return doctorPortalJson({ error: "Unauthorized access to Doctor Portal" }, 401);
  }

  const { id } = await params;

  try {
    let doctorId: string | undefined;
    if (session.user.role === "DOCTOR") {
      const doc = await prisma.doctor.findUnique({
        where: {
          isActive: true,
          userId: session.user.id,
        },
        select: { id: true },
      });
      if (!doc) return doctorPortalJson({ error: "No active doctor profile" }, 403);
      doctorId = doc.id;
    }

    const patientKey = { OR: [{ id }, { patientUid: id }] };

    if (doctorId) {
      const patient = await prisma.patient.findFirst({
        where: { AND: [patientKey, doctorPatientAssignment(doctorId)] },
        select: {
          ...doctorPatientSelect,
          visits: { orderBy: { createdAt: "desc" }, select: doctorVisitSelect },
          pharmacySales: { orderBy: { createdAt: "desc" }, select: doctorDispensationSelect },
        },
      });
      if (!patient) return doctorPortalJson({ error: "Patient not found" }, 404);

      const { visits, pharmacySales, ...demographics } = patient;
      const prescriptions = pharmacySales.map(({ id, createdAt, user, items }) => ({
        id,
        createdAt,
        pharmacistName: user.name,
        items: items.map(({ quantity, medicine }) => ({
          medicineName: medicine.name,
          genericName: medicine.genericName,
          category: medicine.category,
          quantity,
        })),
      }));

      return doctorPortalJson({
        success: true,
        dossier: {
          patient: demographics,
          visits,
          prescriptions,
          summary: {
            totalVisits: visits.length,
            totalMedicinesDispensed: prescriptions.reduce(
              (total, record) => total + record.items.reduce((sum, item) => sum + item.quantity, 0),
              0,
            ),
          },
        },
      });
    }

    const patient = await prisma.patient.findFirst({
      where: patientKey,
      include: {
        visits: {
          orderBy: { createdAt: "desc" },
          include: {
            invoice: {
              include: {
                user: { select: { name: true, role: true } },
                items: true,
              },
            },
          },
        },
        pharmacySales: {
          orderBy: { createdAt: "desc" },
          include: {
            user: { select: { name: true, role: true } },
            items: {
              include: {
                medicine: {
                  select: { name: true, genericName: true, category: true },
                },
              },
            },
          },
        },
        invoices: {
          orderBy: { createdAt: "desc" },
          include: {
            user: { select: { name: true, role: true } },
            items: true,
          },
        },
      },
    });

    if (!patient) {
      return doctorPortalJson({ error: "Patient not found" }, 404);
    }

    // Compute Clinical Summary
    let totalConsultationFees = 0;
    for (const v of patient.visits) {
      totalConsultationFees += v.fee;
    }

    let totalPharmacyExpenditure = 0;
    let totalMedicinesDispensed = 0;
    for (const s of patient.pharmacySales) {
      totalPharmacyExpenditure += s.totalAmount;
      for (const item of s.items) {
        totalMedicinesDispensed += item.quantity;
      }
    }

    const clinicalDossier = {
      patient: {
        id: patient.id,
        patientUid: patient.patientUid,
        name: patient.name,
        phone: patient.phone,
        age: patient.age,
        gender: patient.gender,
        createdAt: patient.createdAt,
      },
      summary: {
        totalVisits: patient.visits.length,
        totalPharmacySales: patient.pharmacySales.length,
        totalMedicinesDispensed,
        totalConsultationFees,
        totalPharmacyExpenditure,
        totalCombinedSpend: totalConsultationFees + totalPharmacyExpenditure,
        firstVisitDate: patient.visits[patient.visits.length - 1]?.createdAt || patient.createdAt,
        latestVisitDate: patient.visits[0]?.createdAt || null,
      },
      visits: patient.visits.map((v) => ({
        id: v.id,
        serviceType: v.serviceType,
        fee: v.fee,
        diagnosis: v.diagnosis,
        notes: v.notes,
        createdAt: v.createdAt,
        invoice: v.invoice
          ? {
              invoiceNumber: v.invoice.invoiceNumber,
              totalAmount: v.invoice.totalAmount,
              discount: v.invoice.discount,
              status: v.invoice.status,
              operatorName: v.invoice.user.name,
              items: v.invoice.items,
            }
          : null,
      })),
      prescriptions: patient.pharmacySales.map((s) => ({
        id: s.id,
        saleNumber: s.saleNumber,
        createdAt: s.createdAt,
        pharmacistName: s.user.name,
        totalAmount: s.totalAmount,
        discount: s.discount,
        items: s.items.map((i) => ({
          medicineName: i.medicine.name,
          genericName: i.medicine.genericName,
          category: i.medicine.category,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          totalPrice: i.totalPrice,
        })),
      })),
      invoices: patient.invoices.map((inv) => ({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        createdAt: inv.createdAt,
        operatorName: inv.user.name,
        totalAmount: inv.totalAmount,
        discount: inv.discount,
        status: inv.status,
        items: inv.items,
      })),
    };

    return doctorPortalJson({
      success: true,
      dossier: clinicalDossier,
    });
  } catch (error: any) {
    console.error("Failed to load patient dossier:", error);
    return doctorPortalJson({ error: "Internal Server Error" }, 500);
  }
}

// Doctor updates / adds diagnosis and clinical notes to a visit
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session.user.role !== "DOCTOR" && session.user.role !== "ADMIN")) {
    return doctorPortalJson({ error: "Unauthorized access to Doctor Portal" }, 401);
  }

  try {
    const body = await req.json();
    const { visitId, diagnosis, notes } = body;

    if (typeof visitId !== "string" || !visitId) {
      return doctorPortalJson({ error: "visitId is required" }, 400);
    }

    const { id: patientKey } = await params;
    const patient = await prisma.patient.findFirst({
      where: { OR: [{ id: patientKey }, { patientUid: patientKey }] },
      select: { id: true },
    });
    if (!patient) return doctorPortalJson({ error: "Patient not found" }, 404);

    const currentVisit = await prisma.visit.findUnique({
      where: { id: visitId },
      select: { id: true, patientId: true, doctorId: true },
    });
    if (!currentVisit || currentVisit.patientId !== patient.id) {
      return doctorPortalJson({ error: "Visit does not belong to the requested patient" }, 404);
    }

    let docId: string | undefined;
    if (session.user.role === "DOCTOR") {
      const doc = await prisma.doctor.findUnique({
        where: {
          isActive: true,
          userId: session.user.id,
        },
        select: { id: true },
      });
      if (!doc) return doctorPortalJson({ error: "No active doctor profile" }, 403);
      docId = doc.id;
      const assignment = await prisma.patient.findFirst({
        where: {
          id: patient.id,
          ...doctorPatientAssignment(doc.id),
        },
        select: { id: true },
      });
      if (!assignment || (currentVisit.doctorId && currentVisit.doctorId !== doc.id)) {
        return doctorPortalJson({ error: "Visit is not assigned to this doctor" }, 403);
      }
    }

    const update = {
      where: {
        id: visitId,
        patientId: patient.id,
        ...(docId ? { doctorId: currentVisit.doctorId } : {}),
      },
      data: {
        diagnosis: typeof diagnosis === "string" ? diagnosis.slice(0, 2000) : null,
        notes: typeof notes === "string" ? notes.slice(0, 10000) : null,
        doctorId: docId,
      },
    };
    const [updatedVisit] = await prisma.$transaction([
      docId
        ? prisma.visit.update({ ...update, select: doctorVisitSelect })
        : prisma.visit.update(update),
      prisma.auditLog.create({
        data: {
          userId: session.user.id,
          action: "CLINICAL_NOTE_RECORDED",
          details: `Dr. ${session.user.name} recorded clinical findings and diagnosis for visit #${visitId.slice(-6)} (Diagnosis: ${diagnosis || "None specified"}).`,
        },
      }),
    ]);

    return doctorPortalJson({
      success: true,
      visit: updatedVisit,
    });
  } catch (error: any) {
    if (error?.code === "P2025") {
      return doctorPortalJson({ error: "Visit assignment changed. Refresh the record and try again." }, 409);
    }
    console.error("Failed to save clinical note:", error);
    return doctorPortalJson({ error: "Failed to save clinical findings" }, 500);
  }
}

