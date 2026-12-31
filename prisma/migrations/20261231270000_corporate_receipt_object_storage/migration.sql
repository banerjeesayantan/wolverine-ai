ALTER TABLE "corporate_expense_receipts"
  ADD COLUMN "storageProvider" VARCHAR(16) NOT NULL DEFAULT 'database',
  ADD COLUMN "objectKey" TEXT,
  ALTER COLUMN "data" DROP NOT NULL;

ALTER TABLE "corporate_expense_receipts"
  ADD CONSTRAINT "corporate_expense_receipts_storage_check"
  CHECK (
    ("storageProvider" = 'database' AND "data" IS NOT NULL AND "objectKey" IS NULL)
    OR
    ("storageProvider" = 'r2' AND "data" IS NULL AND "objectKey" IS NOT NULL)
  );

ALTER TABLE "corporate_expense_receipts"
  ADD CONSTRAINT "corporate_expense_receipts_storage_provider_check"
  CHECK ("storageProvider" IN ('database', 'r2'));
