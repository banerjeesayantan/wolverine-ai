CREATE TABLE "Organization" ("id" TEXT NOT NULL PRIMARY KEY, "ownerId" TEXT NOT NULL, "name" TEXT NOT NULL,
  CONSTRAINT "Organization_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE UNIQUE INDEX "Organization_ownerId_key" ON "Organization"("ownerId");
CREATE TABLE "Department" ("id" TEXT NOT NULL PRIMARY KEY, "organizationId" TEXT NOT NULL, "name" TEXT NOT NULL, "budgetMinor" BIGINT NOT NULL,
  CONSTRAINT "Department_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE UNIQUE INDEX "Department_organizationId_name_key" ON "Department"("organizationId","name");
CREATE TABLE "Expense" ("id" TEXT NOT NULL PRIMARY KEY, "organizationId" TEXT NOT NULL, "departmentId" TEXT NOT NULL, "employeeId" TEXT NOT NULL,
  "merchant" TEXT NOT NULL, "category" TEXT NOT NULL, "businessPurpose" TEXT NOT NULL, "expenseDate" TIMESTAMP(3) NOT NULL, "currency" TEXT NOT NULL,
  "amountMinor" BIGINT NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending', "version" INTEGER NOT NULL DEFAULT 1, "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Expense_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Expense_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE);
CREATE UNIQUE INDEX "Expense_organizationId_idempotencyKey_key" ON "Expense"("organizationId","idempotencyKey");
CREATE TABLE "ExpenseEvent" ("id" TEXT NOT NULL PRIMARY KEY, "expenseId" TEXT NOT NULL, "actorId" TEXT NOT NULL, "decision" TEXT NOT NULL, "reason" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExpenseEvent_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE UNIQUE INDEX "ExpenseEvent_expenseId_idempotencyKey_key" ON "ExpenseEvent"("expenseId","idempotencyKey");

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Organization"
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'UTC',
  ADD COLUMN "fiscalYearStartMonth" INTEGER NOT NULL DEFAULT 1;
