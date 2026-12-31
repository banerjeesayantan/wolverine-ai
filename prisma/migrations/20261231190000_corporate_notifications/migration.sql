CREATE TYPE "CorporateNotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

CREATE TABLE "corporate_notifications" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "actorId" TEXT,
  "type" TEXT NOT NULL,
  "title" VARCHAR(180) NOT NULL,
  "body" VARCHAR(1000) NOT NULL,
  "resourceType" TEXT,
  "resourceId" TEXT,
  "dedupeKey" TEXT NOT NULL,
  "readAt" TIMESTAMP(3),
  "emailStatus" "CorporateNotificationStatus" NOT NULL DEFAULT 'PENDING',
  "emailAttempts" INTEGER NOT NULL DEFAULT 0,
  "lastEmailError" VARCHAR(500),
  "emailSentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_notifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_notifications_org_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_notifications_recipient_fkey" FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_notifications_actor_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "corporate_notifications_attempts_check" CHECK ("emailAttempts" >= 0)
);

CREATE TABLE "corporate_notification_deliveries" (
  "id" TEXT NOT NULL,
  "notificationId" TEXT NOT NULL,
  "attempt" INTEGER NOT NULL,
  "status" "CorporateNotificationStatus" NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'resend',
  "providerId" TEXT,
  "error" VARCHAR(500),
  "attemptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_notification_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_notification_deliveries_notification_fkey" FOREIGN KEY ("notificationId") REFERENCES "corporate_notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "corporate_notifications_dedupe_key" ON "corporate_notifications" ("organizationId", "recipientId", "dedupeKey");
CREATE INDEX "corporate_notifications_recipient_read_created_idx" ON "corporate_notifications" ("recipientId", "readAt", "createdAt");
CREATE INDEX "corporate_notifications_org_created_idx" ON "corporate_notifications" ("organizationId", "createdAt");
CREATE UNIQUE INDEX "corporate_notification_deliveries_attempt_key" ON "corporate_notification_deliveries" ("notificationId", "attempt");
CREATE INDEX "corporate_notification_deliveries_notification_attempted_idx" ON "corporate_notification_deliveries" ("notificationId", "attemptedAt");

CREATE FUNCTION enforce_corporate_notification_tenant() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."recipientId" AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Notification recipient must be an active organization member'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."actorId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."actorId" AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Notification actor must be an active organization member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER corporate_notification_tenant_guard
BEFORE INSERT OR UPDATE OF "organizationId", "recipientId", "actorId"
ON "corporate_notifications"
FOR EACH ROW EXECUTE FUNCTION enforce_corporate_notification_tenant();
