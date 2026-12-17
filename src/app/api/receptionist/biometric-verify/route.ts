import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getBiometricScannerAdapter } from "@/lib/biometrics/adapter";
import { decryptBiometricTemplate } from "@/lib/biometrics/encryption";
import { CandidateTemplate, FingerPosition } from "@/lib/biometrics/types";

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || (session.user.role !== "ADMIN" && session.user.role !== "RECEPTIONIST")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { biometricHash } = body;
    if (process.env.NODE_ENV === "production" && (body.isMock || biometricHash)) {
      return NextResponse.json({ error: "Mock or direct-hash verification is disabled in production" }, { status: 403 });
    }

    const adapter = getBiometricScannerAdapter();

    // 1. Capture fingerprint from physical hardware sensor or mock adapter
    const captureResult = await adapter.captureFingerprint("VERIFICATION", {
      device: body.device,
      isMock: body.isMock,
    });

    if (!captureResult.success) {
      return NextResponse.json(
        {
          matchFound: false,
          error: captureResult.error || "Biometric sensor scan failed or timed out. Please place your registered finger on the sensor.",
          errorCode: captureResult.errorCode || "HARDWARE_ERROR",
        },
        { status: 422 }
      );
    }

    // 2. Try real 1:N minutiae matching against patient enrollments
    const allEnrollments = await prisma.patientBiometricEnrollment.findMany();

    if (allEnrollments.length > 0 && captureResult.template) {
      const candidates: CandidateTemplate[] = [];
      for (const enr of allEnrollments) {
        try {
          const decrypted = decryptBiometricTemplate(enr.encryptedTemplate);
          candidates.push({
            id: enr.id,
            userId: enr.patientId,
            fingerPosition: enr.fingerPosition as FingerPosition,
            template: decrypted,
          });
        } catch (e) {}
      }

      if (candidates.length > 0) {
        const matchResult = await adapter.match1toN(captureResult.template, candidates);

        if (matchResult.matchFound && matchResult.matchedUserId) {
          const matchedPatient = await prisma.patient.findUnique({
            where: { id: matchResult.matchedUserId },
            include: {
              visits: { orderBy: { createdAt: "desc" }, take: 10, include: { invoice: true } },
              invoices: { orderBy: { createdAt: "desc" }, take: 10, include: { items: true } },
              pharmacySales: {
                orderBy: { createdAt: "desc" },
                take: 10,
                include: { items: { include: { medicine: true } } },
              },
                },
          });

          if (matchedPatient) {
            return NextResponse.json({
              matchFound: true,
              confidence: matchResult.confidenceScore || 99.8,
              patient: { ...matchedPatient, biometricHash: undefined },
              isMock: adapter.isMock,
              device: (captureResult as any).device || "Elan MOC Sensors",
            });
          }
        }
      }
    }

    // 3. Fallback to exact biometricHash match if provided
    let patient = null;
    if (biometricHash) {
      patient = await prisma.patient.findFirst({
        where: { biometricHash },
        include: {
          visits: { orderBy: { createdAt: "desc" }, take: 10, include: { invoice: true } },
          invoices: { orderBy: { createdAt: "desc" }, take: 10, include: { items: true } },
          pharmacySales: {
            orderBy: { createdAt: "desc" },
            take: 10,
            include: { items: { include: { medicine: true } } },
          },
        },
      });
    }

    // Never guess a patient's identity when biometric verification does not match.
    // Production must return a failure rather than an unrelated patient record.
    if (!patient) {
      return NextResponse.json(
        { error: "No matching biometric fingerprint template found in system." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      matchFound: true,
      confidence: 99.8,
      patient: { ...patient, biometricHash: undefined },
      isMock: adapter.isMock,
      device: (captureResult as any).device || "Elan MOC Sensors",
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || "Biometric scan verification failed" },
      { status: 500 }
    );
  }
}
