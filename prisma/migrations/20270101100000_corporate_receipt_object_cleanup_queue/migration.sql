CREATE TABLE "corporate_receipt_object_cleanups" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "objectKey" TEXT NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedUntil" TIMESTAMP(3),
  "lockToken" TEXT,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "corporate_receipt_object_cleanups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_receipt_object_cleanups_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_receipt_object_cleanups_status_check"
    CHECK ("status" IN ('PENDING', 'PROCESSING', 'COMPLETED', 'DEAD')),
  CONSTRAINT "corporate_receipt_object_cleanups_attempts_check"
    CHECK ("attempts" >= 0 AND "attempts" <= 8),
  CONSTRAINT "corporate_receipt_object_cleanups_object_key_check"
    CHECK ("objectKey" ~ '^corporate/[A-Za-z0-9_-]+/expenses/[A-Za-z0-9_-]+/[0-9a-f-]{36}$')
);

CREATE UNIQUE INDEX "corporate_receipt_object_cleanups_objectKey_key"
  ON "corporate_receipt_object_cleanups"("objectKey");
CREATE INDEX "corporate_receipt_object_cleanups_status_availableAt_createdAt_idx"
  ON "corporate_receipt_object_cleanups"("status", "availableAt", "createdAt");
CREATE INDEX "corporate_receipt_object_cleanups_status_lockedUntil_idx"
  ON "corporate_receipt_object_cleanups"("status", "lockedUntil");

CREATE OR REPLACE FUNCTION enforce_corporate_receipt_cleanup_tenant()
RETURNS trigger AS $$
BEGIN
  IF split_part(NEW."objectKey", '/', 2) <> NEW."organizationId" THEN
    RAISE EXCEPTION 'receipt cleanup object must belong to its organization';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "corporate_receipt_object_cleanups_tenant_guard"
BEFORE INSERT OR UPDATE OF "organizationId", "objectKey"
ON "corporate_receipt_object_cleanups"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_receipt_cleanup_tenant();
