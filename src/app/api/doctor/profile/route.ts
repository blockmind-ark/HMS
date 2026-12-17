import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { doctorPortalJson } from "@/lib/doctor-portal";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id || (session.user.role !== "DOCTOR" && session.user.role !== "ADMIN")) {
      return doctorPortalJson({ error: "Unauthorized" }, 401);
    }

    const isDoctor = session.user.role === "DOCTOR";
    let doctor = await prisma.doctor.findFirst({
      where: isDoctor
        ? { userId: session.user.id }
        : { OR: [{ userId: session.user.id }, { email: session.user.email }] },
      include: {
        attendances: {
          orderBy: { dateStr: "desc" },
          take: 30,
        },
        leaves: {
          orderBy: { startDate: "desc" },
          take: 15,
        },
        payrolls: {
          orderBy: [{ year: "desc" }, { month: "desc" }],
          take: 12,
        },
      },
    });

    // If admin is inspecting without a linked doctor, fall back to first active doctor
    if (!doctor && session.user.role === "ADMIN") {
      doctor = await prisma.doctor.findFirst({
        where: { isActive: true },
        include: {
          attendances: { orderBy: { dateStr: "desc" }, take: 30 },
          leaves: { orderBy: { startDate: "desc" }, take: 15 },
          payrolls: { orderBy: [{ year: "desc" }, { month: "desc" }], take: 12 },
        },
      });
    }

    if (!doctor) {
      return doctorPortalJson(
        { error: "No doctor profile associated with this account." },
        404
      );
    }

    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();

    // Patient visits assigned to this doctor
    const totalPatientVisits = await prisma.visit.count({
      where: { doctorId: doctor.id },
    });

    const thisMonthVisits = await prisma.visit.count({
      where: {
        doctorId: doctor.id,
        createdAt: {
          gte: new Date(currentYear, currentMonth - 1, 1),
          lt: new Date(currentYear, currentMonth, 1),
        },
      },
    });

    // Working days for this month
    const monthPrefix = `${currentYear}-${String(currentMonth).padStart(2, "0")}`;
    const workingDaysCount = await prisma.doctorAttendance.count({
      where: {
        doctorId: doctor.id,
        dateStr: { startsWith: monthPrefix },
        status: { in: ["PRESENT", "HALF_DAY"] },
      },
    });

    // Current payroll record
    const currentPayroll = doctor.payrolls.find(
      (p) => p.year === currentYear && p.month === currentMonth
    ) || null;

    const payrollFields = (payroll: (typeof doctor.payrolls)[number]) => ({
      id: payroll.id,
      month: payroll.month,
      year: payroll.year,
      basePay: payroll.basePay,
      workingDays: payroll.workingDays,
      totalVisits: payroll.totalVisits,
      bonuses: payroll.bonuses,
      deductions: payroll.deductions,
      netPay: payroll.netPay,
      status: payroll.status,
    });

    return doctorPortalJson({
      success: true,
      doctor: {
        id: doctor.id,
        name: doctor.name,
        specialization: doctor.specialization,
        phone: doctor.phone,
        email: doctor.email,
        baseSalary: doctor.baseSalary,
        perPatientShare: doctor.perPatientShare,
        payType: doctor.payType,
        workingDaysCount: workingDaysCount || 22,
        totalPatientVisits,
        thisMonthVisits,
        currentPayroll: isDoctor && currentPayroll ? payrollFields(currentPayroll) : currentPayroll,
        recentAttendance: doctor.attendances,
        recentLeaves: doctor.leaves,
        payrollHistory: isDoctor ? doctor.payrolls.map(payrollFields) : doctor.payrolls,
      },
    });
  } catch (error: any) {
    console.error("Failed to load doctor profile:", error);
    return doctorPortalJson(
      { error: "Failed to load doctor profile" },
        500
      );
  }
}
