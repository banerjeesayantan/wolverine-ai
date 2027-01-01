CREATE TYPE "CorporateReportScheduleFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

CREATE TABLE "corporate_report_schedules" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "reportKey" VARCHAR(64) NOT NULL,
  "frequency" "CorporateReportScheduleFrequency" NOT NULL,
  "timezone" VARCHAR(64) NOT NULL,
  "hour" INTEGER NOT NULL,
  "minute" INTEGER NOT NULL,
  "weekday" INTEGER,
  "dayOfMonth" INTEGER,
  "nextRunAt" TIMESTAMP(3) NOT NULL,
  "lastRunAt" TIMESTAMP(3),
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "idempotencyKey" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_report_schedules_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "corporate_report_schedules_organizationId_idempotencyKey_key"
  ON "corporate_report_schedules"("organizationId", "idempotencyKey");
CREATE INDEX "corporate_report_schedules_enabled_nextRunAt_id_idx"
  ON "corporate_report_schedules"("enabled", "nextRunAt", "id");
CREATE INDEX "corporate_report_schedules_organizationId_enabled_nextRunAt_idx"
  ON "corporate_report_schedules"("organizationId", "enabled", "nextRunAt");

ALTER TABLE "corporate_report_schedules"
  ADD CONSTRAINT "corporate_report_schedules_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "corporate_report_schedules"
  ADD CONSTRAINT "corporate_report_schedules_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "corporate_report_schedules"
  ADD CONSTRAINT "corporate_report_schedules_updatedById_fkey"
  FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
