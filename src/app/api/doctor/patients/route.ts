import { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { doctorPatientAssignment, doctorPatientSelect, doctorPortalJson } from "@/lib/doctor-portal";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session.user.role !== "DOCTOR" && session.user.role !== "ADMIN")) {
    return doctorPortalJson({ error: "Unauthorized access to Doctor Portal" }, 401);
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get("query")?.trim() || "";

  try {
    let doctorIdFilter: string | undefined = undefined;
    if (session.user.role === "DOCTOR") {
      const doc = await prisma.doctor.findUnique({
        where: {
          isActive: true,
          userId: session.user.id,
        },
        select: { id: true },
      });
      if (!doc) return doctorPortalJson({ error: "No active doctor profile linked to this account" }, 403);
      doctorIdFilter = doc.id;
    }

    const andConditions: Prisma.PatientWhereInput[] = [];

    if (query) {
      andConditions.push({
        OR: [
          { name: { contains: query, mode: "insensitive" } },
          { patientUid: { contains: query, mode: "insensitive" } },
          { phone: { contains: query, mode: "insensitive" } },
        ],
      });
    }

    if (doctorIdFilter) andConditions.push(doctorPatientAssignment(doctorIdFilter));

    const where = { AND: andConditions };
    const recentVisit = {
      orderBy: { createdAt: "desc" as const },
      take: 1,
      select: { serviceType: true, createdAt: true, diagnosis: true },
    };

    if (doctorIdFilter) {
      const patients = await prisma.patient.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        take: 50,
        select: {
          ...doctorPatientSelect,
          visits: { ...recentVisit, where: { doctorId: doctorIdFilter } },
          _count: { select: { visits: { where: { doctorId: doctorIdFilter } } } },
        },
      });

      const formatted = patients.map(({ visits, _count, ...patient }) => ({
        ...patient,
        totalVisits: _count.visits,
        lastVisit: visits[0] ?? null,
      }));
      return doctorPortalJson({ success: true, count: formatted.length, patients: formatted });
    }

    const patients = await prisma.patient.findMany({
      where,
      include: {
        visits: recentVisit,
        _count: {
          select: {
            visits: true,
            pharmacySales: true,
            invoices: true,
          },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 50,
    });

    const formatted = patients.map((p) => ({
      id: p.id,
      patientUid: p.patientUid,
      name: p.name,
      phone: p.phone,
      age: p.age,
      gender: p.gender,
      createdAt: p.createdAt,
      totalVisits: p._count.visits,
      totalSales: p._count.pharmacySales,
      totalInvoices: p._count.invoices,
      lastVisit: p.visits[0] || null,
    }));

    return doctorPortalJson({
      success: true,
      count: formatted.length,
      patients: formatted,
    });
  } catch (error: any) {
    console.error("Doctor patients lookup failed:", error);
    return doctorPortalJson({ error: "Failed to retrieve patients" }, 500);
  }
}

