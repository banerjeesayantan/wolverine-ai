CREATE TYPE "CorporateProjectStatus" AS ENUM ('PLANNED','ACTIVE','ON_HOLD','COMPLETED','CANCELLED');
CREATE TYPE "CorporateProjectBudgetStatus" AS ENUM ('DRAFT','ACTIVE','CLOSED');

ALTER TABLE "Expense" ADD COLUMN "projectId" TEXT;

CREATE TABLE "corporate_projects" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "description" VARCHAR(2000),
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "status" "CorporateProjectStatus" NOT NULL DEFAULT 'PLANNED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_projects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_projects_org_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_projects_department_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_projects_owner_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_projects_dates_check" CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "endsAt" >= "startsAt"),
  CONSTRAINT "corporate_projects_version_check" CHECK ("version" > 0)
);

CREATE TABLE "corporate_project_budgets" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "fiscalYear" INTEGER NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "totalMinor" BIGINT NOT NULL,
  "status" "CorporateProjectBudgetStatus" NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "idempotencyKey" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_project_budgets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_project_budgets_org_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_project_budgets_project_fkey" FOREIGN KEY ("projectId") REFERENCES "corporate_projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_project_budgets_creator_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_project_budgets_amount_check" CHECK ("totalMinor" > 0),
  CONSTRAINT "corporate_project_budgets_period_check" CHECK ("periodEnd" > "periodStart"),
  CONSTRAINT "corporate_project_budgets_version_check" CHECK ("version" > 0)
);

CREATE TABLE "corporate_project_budget_revisions" (
  "id" TEXT NOT NULL,
  "budgetId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "totalMinor" BIGINT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "actorId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_project_budget_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_project_budget_revisions_budget_fkey" FOREIGN KEY ("budgetId") REFERENCES "corporate_project_budgets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_project_budget_revisions_actor_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "corporate_projects_org_code_key" ON "corporate_projects"("organizationId","code");
CREATE UNIQUE INDEX "corporate_projects_org_idempotency_key" ON "corporate_projects"("organizationId","idempotencyKey");
CREATE INDEX "corporate_projects_org_department_status_idx" ON "corporate_projects"("organizationId","departmentId","status");
CREATE INDEX "corporate_projects_org_owner_idx" ON "corporate_projects"("organizationId","ownerId");
CREATE UNIQUE INDEX "corporate_project_budgets_org_idempotency_key" ON "corporate_project_budgets"("organizationId","idempotencyKey");
CREATE UNIQUE INDEX "corporate_project_budgets_project_fiscal_year_key" ON "corporate_project_budgets"("projectId","fiscalYear");
CREATE INDEX "corporate_project_budgets_org_year_status_idx" ON "corporate_project_budgets"("organizationId","fiscalYear","status");
CREATE UNIQUE INDEX "corporate_project_budget_revisions_budget_version_key" ON "corporate_project_budget_revisions"("budgetId","version");
CREATE UNIQUE INDEX "corporate_project_budget_revisions_budget_idempotency_key" ON "corporate_project_budget_revisions"("budgetId","idempotencyKey");
CREATE INDEX "corporate_project_budget_revisions_budget_created_idx" ON "corporate_project_budget_revisions"("budgetId","createdAt");
CREATE INDEX "Expense_org_project_date_idx" ON "Expense"("organizationId","projectId","expenseDate");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_project_fkey" FOREIGN KEY ("projectId") REFERENCES "corporate_projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE FUNCTION enforce_corporate_project_tenant() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Department" d WHERE d."id"=NEW."departmentId" AND d."organizationId"=NEW."organizationId") THEN
    RAISE EXCEPTION 'Project department must belong to the same organization' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "organization_members" m WHERE m."organizationId"=NEW."organizationId" AND m."userId"=NEW."ownerId" AND m."status"='ACTIVE') THEN
    RAISE EXCEPTION 'Project owner must be an active organization member' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_project_tenant_guard BEFORE INSERT OR UPDATE OF "organizationId","departmentId","ownerId" ON "corporate_projects" FOR EACH ROW EXECUTE FUNCTION enforce_corporate_project_tenant();

CREATE FUNCTION enforce_corporate_project_budget_tenant() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "corporate_projects" p WHERE p."id"=NEW."projectId" AND p."organizationId"=NEW."organizationId") THEN
    RAISE EXCEPTION 'Project budget must reference a project in the same organization' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "organization_members" m WHERE m."organizationId"=NEW."organizationId" AND m."userId"=NEW."createdById" AND m."status"='ACTIVE') THEN
    RAISE EXCEPTION 'Project budget creator must be an active organization member' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_project_budget_tenant_guard BEFORE INSERT OR UPDATE OF "organizationId","projectId","createdById" ON "corporate_project_budgets" FOR EACH ROW EXECUTE FUNCTION enforce_corporate_project_budget_tenant();

CREATE FUNCTION enforce_corporate_expense_project_tenant() RETURNS trigger AS $$
BEGIN
  IF NEW."projectId" IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(NEW."projectId"));
    IF NOT EXISTS (
      SELECT 1 FROM "corporate_projects" p
      WHERE p."id"=NEW."projectId" AND p."organizationId"=NEW."organizationId"
        AND p."departmentId"=NEW."departmentId" AND p."status" NOT IN ('COMPLETED','CANCELLED')
    ) THEN
      RAISE EXCEPTION 'Expense project must be open and belong to the same organization and department' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_expense_project_tenant_guard BEFORE INSERT OR UPDATE OF "organizationId","departmentId","projectId" ON "Expense" FOR EACH ROW EXECUTE FUNCTION enforce_corporate_expense_project_tenant();

CREATE FUNCTION enforce_corporate_project_budget_revision_tenant() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "corporate_project_budgets" b
    JOIN "organization_members" m ON m."organizationId"=b."organizationId"
    WHERE b."id"=NEW."budgetId" AND m."userId"=NEW."actorId" AND m."status"='ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Project budget revision actor must be an active organization member' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_project_budget_revision_tenant_guard BEFORE INSERT OR UPDATE OF "budgetId","actorId" ON "corporate_project_budget_revisions" FOR EACH ROW EXECUTE FUNCTION enforce_corporate_project_budget_revision_tenant();

CREATE FUNCTION prevent_corporate_project_budget_revision_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Corporate project budget revisions are immutable' USING ERRCODE='23514';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_project_budget_revision_immutable
BEFORE UPDATE OR DELETE ON "corporate_project_budget_revisions"
FOR EACH ROW EXECUTE FUNCTION prevent_corporate_project_budget_revision_mutation();
