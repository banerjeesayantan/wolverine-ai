CREATE TYPE "CorporateReportJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD');
CREATE TYPE "CorporateReportJobType" AS ENUM ('SNAPSHOT', 'EXPORT');

CREATE TABLE "corporate_report_jobs" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "scheduleId" TEXT,
  "requestedById" TEXT NOT NULL,
  "type" "CorporateReportJobType" NOT NULL,
  "reportKey" VARCHAR(64) NOT NULL,
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "status" "CorporateReportJobStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedUntil" TIMESTAMP(3),
  "lockToken" TEXT,
  "result" JSONB,
  "resultSha256" VARCHAR(64),
  "errorCode" VARCHAR(80),
  "completedAt" TIMESTAMP(3),
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_report_jobs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "corporate_report_jobs_organizationId_idempotencyKey_key"
  ON "corporate_report_jobs"("organizationId", "idempotencyKey");
CREATE INDEX "corporate_report_jobs_status_availableAt_createdAt_idx"
  ON "corporate_report_jobs"("status", "availableAt", "createdAt");
CREATE INDEX "corporate_report_jobs_organizationId_status_createdAt_idx"
  ON "corporate_report_jobs"("organizationId", "status", "createdAt");
CREATE INDEX "corporate_report_jobs_scheduleId_createdAt_idx"
  ON "corporate_report_jobs"("scheduleId", "createdAt");
ALTER TABLE "corporate_report_jobs"
  ADD CONSTRAINT "corporate_report_jobs_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "corporate_report_jobs"
  ADD CONSTRAINT "corporate_report_jobs_scheduleId_fkey"
  FOREIGN KEY ("scheduleId") REFERENCES "corporate_report_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "corporate_report_jobs"
  ADD CONSTRAINT "corporate_report_jobs_requestedById_fkey"
  FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
