import { NextRequest, NextResponse } from "next/server";
import { getStockSession } from "@/lib/pharmacy/stock-session";
import { stockIntakeHistory } from "@/lib/pharmacy/intake-history";
import { stockError } from "@/lib/pharmacy/intake-response";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = (await getStockSession(req))?.user;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    const request = await stockIntakeHistory(user, id);
    return NextResponse.json({ request }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return stockError(error);
  }
}
