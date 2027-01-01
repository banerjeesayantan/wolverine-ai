CREATE TYPE "BudgetPlanStatus" AS ENUM ('DRAFT', 'ACTIVE', 'CLOSED');

CREATE TABLE "corporate_budget_plans" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "fiscalYear" INTEGER NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "currency" TEXT NOT NULL,
  "totalMinor" BIGINT NOT NULL,
  "status" "BudgetPlanStatus" NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "idempotencyKey" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_budget_plans_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_budget_plans_positive_total_check" CHECK ("totalMinor" > 0),
  CONSTRAINT "corporate_budget_plans_valid_period_check" CHECK ("periodEnd" > "periodStart"),
  CONSTRAINT "corporate_budget_plans_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_budget_plans_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "corporate_budget_plans_organizationId_idempotencyKey_key"
  ON "corporate_budget_plans"("organizationId", "idempotencyKey");
CREATE INDEX "corporate_budget_plans_organizationId_fiscalYear_status_idx"
  ON "corporate_budget_plans"("organizationId", "fiscalYear", "status");
CREATE INDEX "corporate_budget_plans_organizationId_periodStart_periodEnd_idx"
  ON "corporate_budget_plans"("organizationId", "periodStart", "periodEnd");

CREATE TABLE "corporate_budget_allocations" (
  "id" TEXT NOT NULL,
  "budgetPlanId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "allocatedMinor" BIGINT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_budget_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_budget_allocations_positive_amount_check" CHECK ("allocatedMinor" > 0),
  CONSTRAINT "corporate_budget_allocations_budgetPlanId_fkey"
    FOREIGN KEY ("budgetPlanId") REFERENCES "corporate_budget_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_budget_allocations_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "corporate_budget_allocations_budgetPlanId_departmentId_key"
  ON "corporate_budget_allocations"("budgetPlanId", "departmentId");
CREATE INDEX "corporate_budget_allocations_departmentId_idx"
  ON "corporate_budget_allocations"("departmentId");

CREATE TABLE "corporate_budget_revisions" (
  "id" TEXT NOT NULL,
  "budgetPlanId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "totalMinor" BIGINT NOT NULL,
  "allocations" JSONB NOT NULL,
  "snapshot" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_budget_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_budget_revisions_budgetPlanId_fkey"
    FOREIGN KEY ("budgetPlanId") REFERENCES "corporate_budget_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "corporate_budget_revisions_budgetPlanId_version_key"
  ON "corporate_budget_revisions"("budgetPlanId", "version");
CREATE UNIQUE INDEX "corporate_budget_revisions_budgetPlanId_idempotencyKey_key"
  ON "corporate_budget_revisions"("budgetPlanId", "idempotencyKey");
CREATE INDEX "corporate_budget_revisions_budgetPlanId_createdAt_idx"
  ON "corporate_budget_revisions"("budgetPlanId", "createdAt");
