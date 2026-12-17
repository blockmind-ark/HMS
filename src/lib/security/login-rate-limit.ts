import { prisma } from "@/lib/prisma";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export async function assertLoginAllowed(userId: string): Promise<void> {
  const [bucket] = await prisma.$queryRaw<{ blocked: boolean }[]>`
    SELECT "failures" >= ${MAX_ATTEMPTS} AND "expiresAt" > CURRENT_TIMESTAMP AS blocked
    FROM "LoginRateLimit" WHERE "userId" = ${userId}
  `;
  if (bucket?.blocked) {
    throw new Error("Too many login attempts. Try again later.");
  }
}

export async function recordLoginFailure(userId: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "LoginRateLimit" ("userId", "failures", "expiresAt")
    VALUES (${userId}, 1, CURRENT_TIMESTAMP + ${WINDOW_MS} * interval '1 millisecond')
    ON CONFLICT ("userId") DO UPDATE SET
      "failures" = CASE
        WHEN "LoginRateLimit"."expiresAt" <= CURRENT_TIMESTAMP THEN 1
        ELSE LEAST("LoginRateLimit"."failures" + 1, ${MAX_ATTEMPTS})
      END,
      "expiresAt" = EXCLUDED."expiresAt"
  `;
}

export async function clearLoginFailures(userId: string): Promise<void> {
  await prisma.loginRateLimit.deleteMany({ where: { userId } });
}
