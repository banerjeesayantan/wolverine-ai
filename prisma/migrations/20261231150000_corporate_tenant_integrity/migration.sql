-- Enforce tenant boundaries at the database layer as a defence in depth.
-- Application authorization remains mandatory; these triggers prevent cross-tenant
-- foreign-key combinations even if a future route/service omits a scope predicate.

CREATE OR REPLACE FUNCTION enforce_corporate_expense_tenant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "Department" d
    WHERE d."id" = NEW."departmentId"
      AND d."organizationId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'Expense department must belong to the same organization'
      USING ERRCODE = '23514', CONSTRAINT = 'expense_department_same_organization';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."employeeId"
      AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Expense submitter must be an active organization member'
      USING ERRCODE = '23514', CONSTRAINT = 'expense_submitter_active_member';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "Expense_enforce_corporate_tenant"
BEFORE INSERT OR UPDATE OF "organizationId", "departmentId", "employeeId"
ON "Expense"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_expense_tenant();

CREATE OR REPLACE FUNCTION enforce_corporate_expense_event_tenant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "Expense" e
    JOIN "organization_members" m
      ON m."organizationId" = e."organizationId"
     AND m."userId" = NEW."actorId"
     AND m."status" = 'ACTIVE'
    WHERE e."id" = NEW."expenseId"
  ) THEN
    RAISE EXCEPTION 'Expense event actor must be an active member of the expense organization'
      USING ERRCODE = '23514', CONSTRAINT = 'expense_event_actor_same_organization';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ExpenseEvent_enforce_corporate_tenant"
BEFORE INSERT OR UPDATE OF "expenseId", "actorId"
ON "ExpenseEvent"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_expense_event_tenant();

CREATE OR REPLACE FUNCTION enforce_corporate_budget_plan_tenant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."createdById"
      AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Budget creator must be an active organization member'
      USING ERRCODE = '23514', CONSTRAINT = 'budget_creator_active_member';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "BudgetPlan_enforce_corporate_tenant"
BEFORE INSERT OR UPDATE OF "organizationId", "createdById"
ON "corporate_budget_plans"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_budget_plan_tenant();

CREATE OR REPLACE FUNCTION enforce_corporate_budget_allocation_tenant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "corporate_budget_plans" b
    JOIN "Department" d ON d."id" = NEW."departmentId"
    WHERE b."id" = NEW."budgetPlanId"
      AND b."organizationId" = d."organizationId"
  ) THEN
    RAISE EXCEPTION 'Budget allocation department must belong to the budget organization'
      USING ERRCODE = '23514', CONSTRAINT = 'budget_allocation_same_organization';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "BudgetAllocation_enforce_corporate_tenant"
BEFORE INSERT OR UPDATE OF "budgetPlanId", "departmentId"
ON "corporate_budget_allocations"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_budget_allocation_tenant();

CREATE OR REPLACE FUNCTION enforce_corporate_budget_revision_tenant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "corporate_budget_plans" b
    JOIN "organization_members" m
      ON m."organizationId" = b."organizationId"
     AND m."userId" = NEW."actorId"
     AND m."status" = 'ACTIVE'
    WHERE b."id" = NEW."budgetPlanId"
  ) THEN
    RAISE EXCEPTION 'Budget revision actor must be an active member of the budget organization'
      USING ERRCODE = '23514', CONSTRAINT = 'budget_revision_actor_same_organization';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "BudgetRevision_enforce_corporate_tenant"
BEFORE INSERT OR UPDATE OF "budgetPlanId", "actorId"
ON "corporate_budget_revisions"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_budget_revision_tenant();
