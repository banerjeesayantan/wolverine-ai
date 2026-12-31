CREATE TYPE "CorporateApprovalAssignmentStatus" AS ENUM ('ACTIVE', 'REPLACED', 'COMPLETED');

CREATE TABLE "corporate_approval_assignments" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "expenseId" TEXT NOT NULL,
  "reviewerId" TEXT NOT NULL,
  "assignedById" TEXT NOT NULL,
  "delegatedFromId" TEXT,
  "status" "CorporateApprovalAssignmentStatus" NOT NULL DEFAULT 'ACTIVE',
  "reason" VARCHAR(500) NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_approval_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_approval_assignments_org_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_approval_assignments_expense_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_approval_assignments_reviewer_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_approval_assignments_assigner_fkey" FOREIGN KEY ("assignedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_approval_assignments_delegator_fkey" FOREIGN KEY ("delegatedFromId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "corporate_approval_assignments_one_active_per_expense"
ON "corporate_approval_assignments" ("expenseId") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "corporate_approval_assignments_org_idempotency_key" ON "corporate_approval_assignments" ("organizationId", "idempotencyKey");
CREATE INDEX "corporate_approval_assignments_reviewer_queue_idx"
ON "corporate_approval_assignments" ("organizationId", "reviewerId", "status", "createdAt");
CREATE INDEX "corporate_approval_assignments_expense_history_idx"
ON "corporate_approval_assignments" ("expenseId", "createdAt");

CREATE FUNCTION enforce_corporate_approval_assignment_tenant() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Expense" e
    WHERE e."id" = NEW."expenseId" AND e."organizationId" = NEW."organizationId"
      AND e."status" IN ('pending', 'in_review', 'flagged')
      AND e."employeeId" <> NEW."reviewerId"
  ) THEN
    RAISE EXCEPTION 'Approval assignment must reference an open same-organization expense and a different reviewer'
      USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."reviewerId" AND m."status" = 'ACTIVE'
      AND m."role" IN ('OWNER', 'ADMIN', 'FINANCE_MANAGER', 'APPROVER')
  ) THEN
    RAISE EXCEPTION 'Approval reviewer must be an active eligible organization member'
      USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."assignedById" AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Approval assigner must be an active organization member'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."delegatedFromId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."delegatedFromId" AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Delegating reviewer must be an active organization member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER corporate_approval_assignment_tenant_guard
BEFORE INSERT OR UPDATE OF "organizationId", "expenseId", "reviewerId", "assignedById", "delegatedFromId"
ON "corporate_approval_assignments"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_approval_assignment_tenant();
