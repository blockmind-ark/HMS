BEGIN;

-- AlterTable
ALTER TABLE "PharmacySaleItem" ADD COLUMN     "stockBatchId" TEXT,
ADD COLUMN     "unitCost" DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "PharmacySaleItem_stockBatchId_idx" ON "PharmacySaleItem"("stockBatchId");

-- AddForeignKey
ALTER TABLE "PharmacySaleItem" ADD CONSTRAINT "PharmacySaleItem_stockBatchId_fkey" FOREIGN KEY ("stockBatchId") REFERENCES "StockBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
