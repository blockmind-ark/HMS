import type { Prisma } from "@prisma/client";

// Expiry dates are calendar dates. Stock remains sellable through its expiry day in Karachi.
export function pharmacyDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const field = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value;
  return `${field("year")}-${field("month")}-${field("day")}`;
}

export function sellableStock(now = new Date()) {
  return {
    approvalStatus: "APPROVED",
    quantity: { gt: 0 },
    expiryDate: { gte: new Date(pharmacyDate(now)) },
  } satisfies Prisma.StockBatchWhereInput;
}
