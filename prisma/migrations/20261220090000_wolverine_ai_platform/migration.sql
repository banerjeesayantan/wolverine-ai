-- Additive migration bringing the original finance schema up to the current Wolverine AI schema.
-- Existing user/account/transaction records are preserved. The new account currency
-- column defaults to USD because the earlier migration removed the original column.

ALTER TABLE "users"
  ADD COLUMN "baseCurrency" TEXT NOT NULL DEFAULT 'USD';

ALTER TABLE "accounts"
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';

ALTER TABLE "transactions"
  ADD COLUMN "lastProcessed" TIMESTAMP(3),
  ADD COLUMN "originalCurrency" TEXT,
  ADD COLUMN "originalAmount" DECIMAL(65,30),
  ADD COLUMN "fxRate" DECIMAL(65,30),
  ADD COLUMN "fxRateAt" TIMESTAMP(3);

CREATE TYPE "AuditAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE');
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');
CREATE TYPE "AgentRunStatus" AS ENUM ('RUNNING', 'AWAITING_APPROVAL', 'SUCCEEDED', 'FAILED');
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

CREATE TABLE "exchange_rates" (
  "id" TEXT NOT NULL,
  "base" TEXT NOT NULL,
  "quote" TEXT NOT NULL,
  "rate" DECIMAL(65,30) NOT NULL,
  "asOf" TIMESTAMP(3) NOT NULL,
  "source" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "transaction_audits" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "transactionId" TEXT NOT NULL,
  "action" "AuditAction" NOT NULL,
  "before" JSONB,
  "after" JSONB,
  "actor" TEXT NOT NULL DEFAULT 'user',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transaction_audits_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "financial_insights" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "period" TEXT NOT NULL,
  "evidence" JSONB NOT NULL,
  "narrative" JSONB NOT NULL,
  "model" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "financial_insights_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "risk_alerts" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "severity" "AlertSeverity" NOT NULL,
  "title" TEXT NOT NULL,
  "detail" TEXT NOT NULL,
  "evidence" JSONB NOT NULL,
  "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
  "dedupeKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "risk_alerts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_executions" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "agent" TEXT NOT NULL,
  "status" "AgentRunStatus" NOT NULL DEFAULT 'RUNNING',
  "input" JSONB NOT NULL,
  "output" JSONB,
  "error" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "steps" JSONB,
  "tokensIn" INTEGER,
  "tokensOut" INTEGER,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "agent_executions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_approvals" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "executionId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "payloadKey" TEXT NOT NULL,
  "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "decidedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_approvals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "exchange_rates_base_quote_asOf_key" ON "exchange_rates"("base", "quote", "asOf");
CREATE INDEX "exchange_rates_base_quote_asOf_idx" ON "exchange_rates"("base", "quote", "asOf");
CREATE INDEX "transaction_audits_userId_createdAt_idx" ON "transaction_audits"("userId", "createdAt");
CREATE INDEX "transaction_audits_transactionId_idx" ON "transaction_audits"("transactionId");
CREATE INDEX "financial_insights_userId_kind_period_idx" ON "financial_insights"("userId", "kind", "period");
CREATE UNIQUE INDEX "risk_alerts_userId_dedupeKey_key" ON "risk_alerts"("userId", "dedupeKey");
CREATE INDEX "risk_alerts_userId_status_idx" ON "risk_alerts"("userId", "status");
CREATE INDEX "agent_executions_userId_startedAt_idx" ON "agent_executions"("userId", "startedAt");
CREATE INDEX "agent_approvals_userId_status_idx" ON "agent_approvals"("userId", "status");
CREATE INDEX "agent_approvals_executionId_idx" ON "agent_approvals"("executionId");

-- Prevent duplicate simultaneously-pending approvals for the same user/action/payload,
-- including concurrent scheduler invocations. Decided/expired requests may be recreated.
CREATE UNIQUE INDEX "agent_approvals_pending_dedupe_key"
  ON "agent_approvals" ("userId", "action", "payloadKey")
  WHERE "status" = 'PENDING';

ALTER TABLE "transaction_audits"
  ADD CONSTRAINT "transaction_audits_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "financial_insights"
  ADD CONSTRAINT "financial_insights_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "risk_alerts"
  ADD CONSTRAINT "risk_alerts_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_executions"
  ADD CONSTRAINT "agent_executions_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_approvals"
  ADD CONSTRAINT "agent_approvals_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_approvals"
  ADD CONSTRAINT "agent_approvals_executionId_fkey"
  FOREIGN KEY ("executionId") REFERENCES "agent_executions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
