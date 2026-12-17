import { NextRequest, NextResponse } from "next/server";
import { getStockSession } from "@/lib/pharmacy/stock-session";
import { prisma } from "@/lib/prisma";

export async function GET(req: NextRequest) {
  const user = (await getStockSession(req))?.user;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const page = Number(req.nextUrl.searchParams.get("page") ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) {
    return NextResponse.json({ error: "Invalid notification page." }, { status: 400 });
  }
  const pageSize = 30;
  const where = { recipientId: user.id };
  const [notifications, unread] = await prisma.$transaction([
    prisma.stockNotification.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize, take: pageSize + 1, select: { id: true, approvalId: true, message: true, createdAt: true, readAt: true },
    }),
    prisma.stockNotification.count({ where: { ...where, readAt: null } }),
  ], { isolationLevel: "RepeatableRead" });
  return NextResponse.json({ notifications: notifications.slice(0, pageSize), unread, hasOlder: notifications.length > pageSize }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(req: NextRequest) {
  const user = (await getStockSession(req))?.user;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (typeof body?.id !== "string" || !body.id || body.id.length > 160) {
    return NextResponse.json({ error: "A notification ID is required." }, { status: 400 });
  }
  await prisma.stockNotification.updateMany({
    where: { id: body.id, recipientId: user.id, readAt: null }, data: { readAt: new Date() },
  });
  return NextResponse.json({ success: true });
}
