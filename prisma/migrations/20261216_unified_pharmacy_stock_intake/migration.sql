-- AlterTable
ALTER TABLE "Medicine" ADD COLUMN     "formPotencySpec" TEXT,
ADD COLUMN     "intakeIdentity" TEXT;

-- AlterTable
ALTER TABLE "StockBatch" ALTER COLUMN "mfgDate" DROP NOT NULL;

-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "decidedAt" TIMESTAMP(3),
ADD COLUMN     "decidedById" TEXT,
ADD COLUMN     "receiving" JSONB,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "MedicineInventory" ADD COLUMN     "approvalId" TEXT,
ADD COLUMN     "correctedFromId" TEXT,
ADD COLUMN     "intakeKey" TEXT,
ADD COLUMN     "intakePayloadHash" TEXT,
ADD COLUMN     "medicineId" TEXT,
ADD COLUMN     "mfgDate" TIMESTAMP(3),
ADD COLUMN     "purchaseDate" TIMESTAMP(3),
ADD COLUMN     "source" TEXT,
ADD COLUMN     "stockBatchId" TEXT,
ADD COLUMN     "supplierName" TEXT;

-- CreateTable
CREATE TABLE "StockNotification" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "StockNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockNotification_recipientId_readAt_createdAt_idx" ON "StockNotification"("recipientId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StockNotification_recipientId_approvalId_kind_key" ON "StockNotification"("recipientId", "approvalId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Medicine_intakeIdentity_key" ON "Medicine"("intakeIdentity");

-- CreateIndex
CREATE INDEX "StockBatch_medicineId_approvalStatus_expiryDate_idx" ON "StockBatch"("medicineId", "approvalStatus", "expiryDate");

-- CreateIndex
CREATE INDEX "StockBatch_medicineId_batchNumber_idx" ON "StockBatch"("medicineId", "batchNumber");

-- CreateIndex
CREATE INDEX "ApprovalRequest_type_status_idx" ON "ApprovalRequest"("type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MedicineInventory_approvalId_key" ON "MedicineInventory"("approvalId");

-- CreateIndex
CREATE UNIQUE INDEX "MedicineInventory_correctedFromId_key" ON "MedicineInventory"("correctedFromId");

-- CreateIndex
CREATE UNIQUE INDEX "MedicineInventory_intakeKey_key" ON "MedicineInventory"("intakeKey");

-- CreateIndex
CREATE INDEX "MedicineInventory_medicineId_batchNo_idx" ON "MedicineInventory"("medicineId", "batchNo");

-- CreateIndex
CREATE INDEX "MedicineInventory_stockBatchId_idx" ON "MedicineInventory"("stockBatchId");

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockNotification" ADD CONSTRAINT "StockNotification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockNotification" ADD CONSTRAINT "StockNotification_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "ApprovalRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineInventory" ADD CONSTRAINT "MedicineInventory_medicineId_fkey" FOREIGN KEY ("medicineId") REFERENCES "Medicine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineInventory" ADD CONSTRAINT "MedicineInventory_stockBatchId_fkey" FOREIGN KEY ("stockBatchId") REFERENCES "StockBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineInventory" ADD CONSTRAINT "MedicineInventory_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "ApprovalRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineInventory" ADD CONSTRAINT "MedicineInventory_correctedFromId_fkey" FOREIGN KEY ("correctedFromId") REFERENCES "MedicineInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

