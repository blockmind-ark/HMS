import type { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "../auth";
import { checkPortalAccess } from "../security/ip-restriction";

export async function getStockSession(request: NextRequest) {
  const session = await getServerSession(authOptions);
  const role = session?.user?.role;
  if (role !== "ADMIN" && role !== "PHARMACIST") return null;
  const portal = role === "ADMIN" ? "admin" : "pharmacist";
  return checkPortalAccess(request, portal).allowed ? session : null;
}
