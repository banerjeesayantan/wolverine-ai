CREATE TABLE "corporate_approval_policies" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdById" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_approval_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_approval_policies_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_approval_policies_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_approval_policies_updatedById_fkey"
    FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "corporate_approval_policies_organizationId_key"
  ON "corporate_approval_policies"("organizationId");

CREATE TABLE "corporate_approval_policy_stages" (
  "id" TEXT NOT NULL,
  "policyId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "requiredRole" "OrganizationRole" NOT NULL,
  "label" VARCHAR(120) NOT NULL,
  CONSTRAINT "corporate_approval_policy_stages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_approval_policy_stages_policyId_fkey"
    FOREIGN KEY ("policyId") REFERENCES "corporate_approval_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "corporate_approval_policy_stages_policyId_sequence_key"
  ON "corporate_approval_policy_stages"("policyId", "sequence");

CREATE TABLE "corporate_expense_approval_steps" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "expenseId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "requiredRole" "OrganizationRole" NOT NULL,
  "label" VARCHAR(120) NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "decidedById" TEXT,
  "decision" VARCHAR(24),
  "reason" VARCHAR(500),
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_expense_approval_steps_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_expense_approval_steps_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_approval_steps_expenseId_fkey"
    FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_approval_steps_decidedById_fkey"
    FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_expense_approval_steps_status_check"
    CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED'))
);

CREATE UNIQUE INDEX "corporate_expense_approval_steps_expenseId_sequence_key"
  ON "corporate_expense_approval_steps"("expenseId", "sequence");
CREATE INDEX "corporate_expense_approval_steps_organizationId_expenseId_sequence_idx"
  ON "corporate_expense_approval_steps"("organizationId", "expenseId", "sequence");
CREATE INDEX "corporate_expense_approval_steps_organizationId_status_requiredRole_idx"
  ON "corporate_expense_approval_steps"("organizationId", "status", "requiredRole");

CREATE OR REPLACE FUNCTION enforce_corporate_expense_approval_step_tenant()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Expense" e
    WHERE e."id" = NEW."expenseId"
      AND e."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'expense approval step must reference an expense in the same organization'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."decidedById" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."decidedById"
      AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'expense approval decision actor must be an active organization member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER corporate_expense_approval_step_tenant_guard
BEFORE INSERT OR UPDATE ON "corporate_expense_approval_steps"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_expense_approval_step_tenant();
