import { NextRequest, NextResponse } from "next/server";
import { getStockSession } from "@/lib/pharmacy/stock-session";
import { prisma } from "@/lib/prisma";
import { submitStockIntake } from "@/lib/pharmacy/stock-intake";
import { intakeResponse, stockError } from "@/lib/pharmacy/intake-response";

export async function GET(req: NextRequest) {
  const session = await getStockSession(req);
  if (!session || (session.user.role !== "ADMIN" && session.user.role !== "PHARMACIST")) {
    return NextResponse.json({ error: "Unauthorized access to medicine inventory" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search")?.trim() || "";
  const filterCredit = searchParams.get("filterCredit") || searchParams.get("isCredit") || "ALL";
  const sortBy = searchParams.get("sortBy") || "sNo";
  const sortOrder = searchParams.get("sortOrder") === "desc" ? "desc" : "asc";

  const where: any = {};

  if (search) {
    where.OR = [
      { itemName: { contains: search, mode: "insensitive" } },
      { formPotencySpec: { contains: search, mode: "insensitive" } },
      { batchNo: { contains: search, mode: "insensitive" } },
    ];
  }

  if (filterCredit === "CREDIT" || filterCredit === "true") {
    where.isCredit = true;
  } else if (filterCredit === "CASH" || filterCredit === "false") {
    where.isCredit = false;
  }

  const orderBy: any = {};
  const validSortCols = [
    "sNo",
    "itemName",
    "formPotencySpec",
    "pkgPacks",
    "nosPerPack",
    "totalCost",
    "perUnitCost",
    "perPackCost",
    "totalValue",
    "perUnitSelling",
    "qtyPurchased",
    "batchNo",
    "expiryDate",
  ];

  if (validSortCols.includes(sortBy)) {
    orderBy[sortBy] = sortOrder;
  } else {
    orderBy.sNo = "asc";
  }

  try {
    const [medicines, allItems] = await Promise.all([
      prisma.medicineInventory.findMany({
        where,
        orderBy,
        include: { approval: true, medicine: true, correctedBy: { select: { id: true } }, stockBatch: true },
      }),
      prisma.medicineInventory.findMany({
        where: { OR: [{ approvalId: null }, { approval: { status: "APPROVED" } }] },
        select: {
          totalCost: true,
          totalValue: true,
          qtyPurchased: true,
          isCredit: true,
        },
      }),
    ]);

    const totalCost = allItems.reduce((sum, item) => sum + item.totalCost, 0);
    const totalValue = allItems.reduce((sum, item) => sum + item.totalValue, 0);
    const totalUnits = allItems.reduce((sum, item) => sum + item.qtyPurchased, 0);
    const creditCount = allItems.filter((i) => i.isCredit).length;
    const cashCount = allItems.filter((i) => !i.isCredit).length;
    const creditTotalCost = allItems
      .filter((i) => i.isCredit)
      .reduce((sum, i) => sum + i.totalCost, 0);
    const cashTotalCost = allItems
      .filter((i) => !i.isCredit)
      .reduce((sum, i) => sum + i.totalCost, 0);

    return NextResponse.json({
      success: true,
      medicines: medicines.map(({ medicine, correctedBy, ...entry }) => ({
        ...intakeResponse(entry), catalog: medicine, hasCorrection: Boolean(correctedBy),
        canCorrect: entry.approval?.requestedById === session.user.id,
      })),
      summary: {
        totalCost,
        totalValue,
        totalUnits,
        totalItemsCount: allItems.length,
        creditCount,
        cashCount,
        creditTotalCost,
        cashTotalCost,
        potentialMargin: totalValue - totalCost,
      },
    });
  } catch (error: any) {
    console.error("Failed to fetch medicine inventory:", error?.code || "unknown");
    return NextResponse.json(
      { error: "Internal server error fetching medicine inventory" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const session = await getStockSession(req);
  if (!session || !["ADMIN", "PHARMACIST"].includes(session.user.role)) {
    return NextResponse.json({ error: "Unauthorized to add medicine inventory entries" }, { status: 401 });
  }
  try {
    const entry = await submitStockIntake(session.user, "PURCHASE_SHEET", await req.json(),
      req.headers.get("Idempotency-Key"));
    return NextResponse.json({ success: true, medicine: intakeResponse(entry), approvalStatus: entry.approval?.status });
  } catch (error) {
    return stockError(error);
  }
}
