import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

export const doctorPatientSelect = {
  id: true,
  patientUid: true,
  name: true,
  phone: true,
  age: true,
  gender: true,
  createdAt: true,
} satisfies Prisma.PatientSelect;

export const doctorVisitSelect = {
  id: true,
  serviceType: true,
  diagnosis: true,
  notes: true,
  createdAt: true,
} satisfies Prisma.VisitSelect;

export const doctorDispensationSelect = {
  id: true,
  createdAt: true,
  user: { select: { name: true } },
  items: {
    select: {
      quantity: true,
      medicine: { select: { name: true, genericName: true, category: true } },
    },
  },
} satisfies Prisma.PharmacySaleSelect;

export function doctorPatientAssignment(doctorId: string): Prisma.PatientWhereInput {
  return {
    OR: [
      { visits: { some: { doctorId } } },
      { tokenLogs: { some: { doctorId } } },
    ],
  };
}

export function doctorPortalJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}
