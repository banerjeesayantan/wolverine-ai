CREATE TABLE "corporate_membership_events" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "targetUserId" TEXT,
  "invitationId" TEXT,
  "action" VARCHAR(40) NOT NULL,
  "reason" VARCHAR(500),
  "snapshot" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_membership_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_membership_events_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_membership_events_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_membership_events_targetUserId_fkey"
    FOREIGN KEY ("targetUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "corporate_membership_events_organizationId_createdAt_id_idx"
  ON "corporate_membership_events"("organizationId", "createdAt", "id");
CREATE INDEX "corporate_membership_events_organizationId_targetUserId_createdAt_idx"
  ON "corporate_membership_events"("organizationId", "targetUserId", "createdAt");

CREATE OR REPLACE FUNCTION prevent_corporate_membership_event_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'corporate membership events are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "corporate_membership_events_append_only"
BEFORE UPDATE OR DELETE ON "corporate_membership_events"
FOR EACH ROW EXECUTE FUNCTION prevent_corporate_membership_event_mutation();
