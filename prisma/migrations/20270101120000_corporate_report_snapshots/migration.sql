CREATE TABLE "corporate_report_snapshots" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "reportKey" VARCHAR(64) NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "payload" JSONB NOT NULL,
  "payloadSha256" VARCHAR(64) NOT NULL,
  "generatedById" TEXT NOT NULL,
  "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_report_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_report_snapshots_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "corporate_report_snapshots_organizationId_reportKey_generatedAt_idx"
  ON "corporate_report_snapshots"("organizationId", "reportKey", "generatedAt");
CREATE INDEX "corporate_report_snapshots_organizationId_periodStart_periodEnd_idx"
  ON "corporate_report_snapshots"("organizationId", "periodStart", "periodEnd");
