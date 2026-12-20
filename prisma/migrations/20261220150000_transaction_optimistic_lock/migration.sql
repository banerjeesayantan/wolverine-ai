-- Add a monotonic optimistic-lock token to existing transactions.
-- Existing rows receive version 0 without changing any financial data.
ALTER TABLE "transactions"
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
