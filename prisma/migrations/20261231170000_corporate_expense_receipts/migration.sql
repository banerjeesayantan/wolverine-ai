CREATE TABLE "corporate_expense_receipts" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "expenseId" TEXT NOT NULL,
  "uploadedById" TEXT NOT NULL,
  "fileName" VARCHAR(180) NOT NULL,
  "contentType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "data" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_expense_receipts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_expense_receipts_expenseId_fkey"
    FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_receipts_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_receipts_uploadedById_fkey"
    FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_receipts_size_check" CHECK ("sizeBytes" BETWEEN 1 AND 5242880),
  CONSTRAINT "corporate_expense_receipts_type_check" CHECK ("contentType" IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT "corporate_expense_receipts_hash_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "corporate_expense_receipts_expenseId_key" ON "corporate_expense_receipts"("expenseId");
CREATE INDEX "corporate_expense_receipts_organizationId_createdAt_idx" ON "corporate_expense_receipts"("organizationId", "createdAt");

CREATE FUNCTION enforce_corporate_receipt_tenant() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Expense" e
    WHERE e."id" = NEW."expenseId" AND e."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'Receipt expense must belong to the same organization'
      USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."uploadedById"
      AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Receipt uploader must be an active organization member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER corporate_receipt_tenant_guard
BEFORE INSERT OR UPDATE OF "organizationId", "expenseId", "uploadedById"
ON "corporate_expense_receipts"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_receipt_tenant();
