CREATE INDEX "ExpenseEvent_expenseId_createdAt_idx"
  ON "ExpenseEvent"("expenseId", "createdAt");
CREATE INDEX "corporate_integration_events_organizationId_createdAt_idx"
  ON "corporate_integration_events"("organizationId", "createdAt");
CREATE INDEX "corporate_approval_assignments_organizationId_createdAt_idx"
  ON "corporate_approval_assignments"("organizationId", "createdAt");
