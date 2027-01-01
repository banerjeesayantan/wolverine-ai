CREATE TABLE "corporate_expense_receipt_events" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "expenseId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "action" VARCHAR(16) NOT NULL,
  "fileName" TEXT NOT NULL,
  "contentType" VARCHAR(80) NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "sha256" VARCHAR(64) NOT NULL,
  "storageProvider" VARCHAR(16) NOT NULL,
  "objectKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_expense_receipt_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_expense_receipt_events_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_receipt_events_expenseId_fkey"
    FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_receipt_events_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_receipt_events_action_check"
    CHECK ("action" IN ('UPLOADED', 'DELETED')),
  CONSTRAINT "corporate_expense_receipt_events_storage_check"
    CHECK ("storageProvider" IN ('database', 'r2')),
  CONSTRAINT "corporate_expense_receipt_events_size_check"
    CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 5242880)
);

CREATE INDEX "corporate_expense_receipt_events_organizationId_createdAt_id_idx"
  ON "corporate_expense_receipt_events"("organizationId", "createdAt", "id");
CREATE INDEX "corporate_expense_receipt_events_organizationId_expenseId_createdAt_idx"
  ON "corporate_expense_receipt_events"("organizationId", "expenseId", "createdAt");

CREATE OR REPLACE FUNCTION prevent_corporate_expense_receipt_event_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'corporate expense receipt events are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "corporate_expense_receipt_events_append_only"
BEFORE UPDATE OR DELETE ON "corporate_expense_receipt_events"
FOR EACH ROW EXECUTE FUNCTION prevent_corporate_expense_receipt_event_mutation();

CREATE OR REPLACE FUNCTION enforce_corporate_expense_receipt_event_tenant()
RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members"
    WHERE "organizationId" = NEW."organizationId"
      AND "userId" = NEW."actorId"
      AND "status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'corporate receipt event actor must be an active organization member';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "expenses"
    WHERE "id" = NEW."expenseId"
      AND "organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'corporate receipt event expense must belong to the organization';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "corporate_expense_receipt_events_tenant_guard"
BEFORE INSERT ON "corporate_expense_receipt_events"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_expense_receipt_event_tenant();
