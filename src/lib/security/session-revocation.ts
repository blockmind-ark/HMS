import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/prisma";

// A JWT contains only an HMAC proof, never the password hash or the secret.
// Password hash, role, or account updates immediately revoke older JWTs.
export function makeSessionProof(user: { id: string; password: string; role: string; updatedAt: Date }): string {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("NEXTAUTH_SECRET missing or too short");
  return createHmac("sha256", secret)
    .update(`${user.id}\u0000${user.password}\u0000${user.role}\u0000${user.updatedAt.toISOString()}`)
    .digest("hex");
}

export async function validateSessionProof(userId?: string, proof?: string): Promise<{ id: string; role: string; email: string; name: string } | null> {
  if (!userId || !proof || !/^[a-f0-9]{64}$/.test(proof)) return null;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, password: true, role: true, updatedAt: true } });
  if (!user) return null;
  const expected = Buffer.from(makeSessionProof(user), "hex");
  const submitted = Buffer.from(proof, "hex");
  if (!timingSafeEqual(expected, submitted)) return null;
  return { id: user.id, role: user.role, name: user.name, email: user.email };
}
