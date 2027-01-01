ALTER TABLE "Organization"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "corporate_organization_settings_events" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL DEFAULT 'UPDATE',
  "version" INTEGER NOT NULL,
  "snapshot" JSONB NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_organization_settings_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_organization_settings_events_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_organization_settings_events_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_organization_settings_events_version_check" CHECK ("version" > 0),
  CONSTRAINT "corporate_organization_settings_events_reason_check" CHECK (length(trim("reason")) > 0)
);

CREATE UNIQUE INDEX "corporate_organization_settings_events_organizationId_version_key"
  ON "corporate_organization_settings_events"("organizationId", "version");
CREATE UNIQUE INDEX "corporate_organization_settings_events_organizationId_idempotencyKey_key"
  ON "corporate_organization_settings_events"("organizationId", "idempotencyKey");
CREATE INDEX "corporate_organization_settings_events_organizationId_createdAt_idx"
  ON "corporate_organization_settings_events"("organizationId", "createdAt");

CREATE FUNCTION enforce_corporate_organization_settings_actor() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."actorId"
      AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Organization settings actor must be an active member' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER corporate_organization_settings_actor_guard
  BEFORE INSERT OR UPDATE OF "organizationId", "actorId"
  ON "corporate_organization_settings_events"
  FOR EACH ROW EXECUTE FUNCTION enforce_corporate_organization_settings_actor();

CREATE FUNCTION prevent_corporate_organization_settings_event_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Corporate organization settings events are immutable' USING ERRCODE='23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER corporate_organization_settings_event_immutable
  BEFORE UPDATE OR DELETE ON "corporate_organization_settings_events"
  FOR EACH ROW EXECUTE FUNCTION prevent_corporate_organization_settings_event_mutation();
