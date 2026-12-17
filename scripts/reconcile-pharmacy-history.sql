\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY ISOLATION LEVEL REPEATABLE READ;

-- Unlinked history stays intact. A matching name and batch is evidence for review, not proof of receipt.
WITH candidates AS (
  SELECT p.id, count(DISTINCT m.id) AS medicines,
    count(DISTINCT b.id) FILTER (WHERE b."approvalStatus" = 'APPROVED') AS approved_batches,
    count(DISTINCT b.id) FILTER (WHERE b."approvalStatus" = 'PENDING') AS pending_batches
  FROM "MedicineInventory" p
  LEFT JOIN "Medicine" m ON lower(btrim(m.name)) = lower(btrim(p."itemName"))
  LEFT JOIN "StockBatch" b ON b."medicineId" = m.id AND upper(btrim(b."batchNumber")) = upper(btrim(p."batchNo"))
  WHERE p."approvalId" IS NULL GROUP BY p.id
), review AS (
  SELECT id, CASE
    WHEN medicines = 0 THEN 'orphan purchase: no catalog name match'
    WHEN medicines > 1 OR approved_batches + pending_batches > 1 THEN 'ambiguous: multiple catalog or batch matches'
    WHEN approved_batches = 1 THEN 'possible existing inventory: compare receiving and sales before any linkage'
    WHEN pending_batches = 1 THEN 'possible existing pending intake'
    ELSE 'catalog name match only: receiving evidence required'
  END AS finding FROM candidates
)
SELECT finding, count(*) AS records, array_agg(id ORDER BY id) AS purchase_ids
FROM review GROUP BY finding ORDER BY finding;

SELECT count(*) AS catalog_records FROM "Medicine";
SELECT "approvalStatus", count(*) AS batches, sum(quantity) AS recorded_units
FROM "StockBatch" GROUP BY "approvalStatus" ORDER BY "approvalStatus";

SELECT array_agg(id ORDER BY id) AS candidate_catalog_ids, count(*) AS rows
FROM "Medicine"
GROUP BY lower(btrim(name)), lower(btrim("genericName")), "itemType", lower(btrim(coalesce("formPotencySpec", '')))
HAVING count(*) > 1;

SELECT "medicineId", array_agg(id ORDER BY id) AS candidate_batch_ids, count(*) AS rows, sum(quantity) AS recorded_units
FROM "StockBatch"
WHERE "approvalStatus" IN ('APPROVED', 'PENDING')
GROUP BY "medicineId", upper(btrim("batchNumber"))
HAVING count(*) > 1;

ROLLBACK;
