ALTER TABLE "Expense"
  ADD COLUMN "policyVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "policyFlags" JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE "corporate_expense_policies" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "maxExpenseMinor" BIGINT,
  "allowedCategories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdById" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_expense_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_expense_policies_max_positive_check"
    CHECK ("maxExpenseMinor" IS NULL OR "maxExpenseMinor" > 0),
  CONSTRAINT "corporate_expense_policies_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_policies_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_policies_updatedById_fkey"
    FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "corporate_expense_policies_organizationId_key"
  ON "corporate_expense_policies"("organizationId");

CREATE OR REPLACE FUNCTION enforce_corporate_expense_policy_tenant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."createdById"
      AND m."status" = 'ACTIVE'
  ) OR NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."updatedById"
      AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Expense policy actors must be active members of the policy organization'
      USING ERRCODE = '23514', CONSTRAINT = 'expense_policy_actor_same_organization';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CorporateExpensePolicy_enforce_tenant"
BEFORE INSERT OR UPDATE OF "organizationId", "createdById", "updatedById"
ON "corporate_expense_policies"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_expense_policy_tenant();
