CREATE TABLE "corporate_notification_outbox" (
  "id" TEXT NOT NULL,
  "notificationId" TEXT NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastError" VARCHAR(500),
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_notification_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_notification_outbox_notificationId_fkey"
    FOREIGN KEY ("notificationId") REFERENCES "corporate_notifications"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_notification_outbox_status_check"
    CHECK ("status" IN ('PENDING', 'COMPLETED', 'DEAD'))
);

CREATE UNIQUE INDEX "corporate_notification_outbox_notificationId_key"
  ON "corporate_notification_outbox"("notificationId");
CREATE INDEX "corporate_notification_outbox_status_nextAttemptAt_createdAt_idx"
  ON "corporate_notification_outbox"("status", "nextAttemptAt", "createdAt");
