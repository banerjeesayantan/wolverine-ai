CREATE TYPE "CorporateAIActionType" AS ENUM ('BUDGET_ALLOCATION_ADJUSTMENT');
CREATE TYPE "CorporateAIActionStatus" AS ENUM ('PENDING', 'EXECUTED', 'REJECTED', 'EXPIRED', 'STALE');

CREATE TABLE "corporate_ai_action_proposals" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "actionType" "CorporateAIActionType" NOT NULL,
  "status" "CorporateAIActionStatus" NOT NULL DEFAULT 'PENDING',
  "targetId" TEXT NOT NULL,
  "expectedVersion" INTEGER NOT NULL,
  "payload" JSONB NOT NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "proposedById" TEXT NOT NULL,
  "decidedById" TEXT,
  "decisionReason" VARCHAR(500),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "executedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_ai_action_proposals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "corporate_ai_action_proposals_organizationId_idempotencyKey_key"
  ON "corporate_ai_action_proposals"("organizationId", "idempotencyKey");
CREATE INDEX "corporate_ai_action_proposals_organizationId_status_createdAt_idx"
  ON "corporate_ai_action_proposals"("organizationId", "status", "createdAt");
CREATE INDEX "corporate_ai_action_proposals_organizationId_targetId_createdAt_idx"
  ON "corporate_ai_action_proposals"("organizationId", "targetId", "createdAt");

ALTER TABLE "corporate_ai_action_proposals"
  ADD CONSTRAINT "corporate_ai_action_proposals_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "corporate_ai_action_proposals"
  ADD CONSTRAINT "corporate_ai_action_proposals_proposedById_fkey"
  FOREIGN KEY ("proposedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "corporate_ai_action_proposals"
  ADD CONSTRAINT "corporate_ai_action_proposals_decidedById_fkey"
  FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
