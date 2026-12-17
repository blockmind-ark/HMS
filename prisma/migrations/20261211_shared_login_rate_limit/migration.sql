-- CreateTable
CREATE TABLE "LoginRateLimit" (
    "userId" TEXT NOT NULL,
    "failures" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LoginRateLimit_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "LoginRateLimit" ADD CONSTRAINT "LoginRateLimit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

