-- Persist the currency in which each user's budget amount is denominated.
ALTER TABLE "budgets"
ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';

-- Existing budget amounts were previously interpreted in the user's reporting currency.
UPDATE "budgets" AS budget
SET "currency" = users."baseCurrency"
FROM "users" AS users
WHERE budget."userId" = users."id";
