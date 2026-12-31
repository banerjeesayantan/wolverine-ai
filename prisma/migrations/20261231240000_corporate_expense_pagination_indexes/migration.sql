-- Support organization-scoped keyset pagination and common expense filters.
CREATE INDEX "expense_org_created_id_idx"
  ON "Expense" ("organizationId", "createdAt", "id");

CREATE INDEX "expense_org_status_created_id_idx"
  ON "Expense" ("organizationId", "status", "createdAt", "id");

CREATE INDEX "expense_org_department_created_id_idx"
  ON "Expense" ("organizationId", "departmentId", "createdAt", "id");
