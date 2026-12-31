CREATE TYPE "CorporateIntegrationStatus" AS ENUM ('REQUESTED', 'CANCELLED', 'CONNECTED', 'DISCONNECTED', 'ERROR');

CREATE TABLE "corporate_integration_connections" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "providerKey" VARCHAR(80) NOT NULL,
  "category" VARCHAR(40) NOT NULL,
  "displayName" VARCHAR(120) NOT NULL,
  "status" "CorporateIntegrationStatus" NOT NULL DEFAULT 'REQUESTED',
  "version" INTEGER NOT NULL DEFAULT 1,
  "requestedById" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_integration_connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_integration_connections_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_integration_connections_requestedById_fkey"
    FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_integration_connections_updatedById_fkey"
    FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_integration_provider_key_check" CHECK ("providerKey" ~ '^[a-z0-9][a-z0-9._-]{1,79}$'),
  CONSTRAINT "corporate_integration_category_check" CHECK ("category" ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  CONSTRAINT "corporate_integration_display_name_check" CHECK (length(trim("displayName")) > 0),
  CONSTRAINT "corporate_integration_version_check" CHECK ("version" > 0)
);
CREATE UNIQUE INDEX "corporate_integration_connections_organizationId_providerKey_key"
  ON "corporate_integration_connections"("organizationId", "providerKey");
CREATE UNIQUE INDEX "corporate_integration_connections_organizationId_idempotencyKey_key"
  ON "corporate_integration_connections"("organizationId", "idempotencyKey");
CREATE INDEX "corporate_integration_connections_organizationId_status_category_idx"
  ON "corporate_integration_connections"("organizationId", "status", "category");

CREATE TABLE "corporate_integration_events" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "integrationId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_integration_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_integration_events_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_integration_events_integrationId_fkey"
    FOREIGN KEY ("integrationId") REFERENCES "corporate_integration_connections"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_integration_events_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_integration_events_version_check" CHECK ("version" > 0),
  CONSTRAINT "corporate_integration_events_reason_check" CHECK (length(trim("reason")) > 0)
);
CREATE UNIQUE INDEX "corporate_integration_events_integrationId_version_key"
  ON "corporate_integration_events"("integrationId", "version");
CREATE UNIQUE INDEX "corporate_integration_events_organizationId_idempotencyKey_key"
  ON "corporate_integration_events"("organizationId", "idempotencyKey");
CREATE INDEX "corporate_integration_events_organizationId_integrationId_createdAt_idx"
  ON "corporate_integration_events"("organizationId", "integrationId", "createdAt");

CREATE FUNCTION enforce_corporate_integration_actor() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."requestedById"
      AND m."status" = 'ACTIVE'
  ) OR NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."updatedById"
      AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Integration actors must be active organization members' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_integration_actor_guard
  BEFORE INSERT OR UPDATE OF "organizationId", "requestedById", "updatedById"
  ON "corporate_integration_connections"
  FOR EACH ROW EXECUTE FUNCTION enforce_corporate_integration_actor();

CREATE FUNCTION enforce_corporate_integration_event_tenant() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "corporate_integration_connections" c
    WHERE c."id" = NEW."integrationId" AND c."organizationId" = NEW."organizationId"
  ) OR NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId" = NEW."organizationId"
      AND m."userId" = NEW."actorId"
      AND m."status" = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Integration event must belong to an active member and matching organization' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_integration_event_tenant_guard
  BEFORE INSERT OR UPDATE OF "organizationId", "integrationId", "actorId"
  ON "corporate_integration_events"
  FOR EACH ROW EXECUTE FUNCTION enforce_corporate_integration_event_tenant();

CREATE FUNCTION prevent_corporate_integration_event_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Corporate integration events are immutable' USING ERRCODE='23514';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_integration_event_immutable
  BEFORE UPDATE OR DELETE ON "corporate_integration_events"
  FOR EACH ROW EXECUTE FUNCTION prevent_corporate_integration_event_mutation();

CREATE FUNCTION guard_corporate_integration_status() RETURNS trigger AS $$
BEGIN
  IF NEW."organizationId" <> OLD."organizationId" OR NEW."providerKey" <> OLD."providerKey" THEN
    RAISE EXCEPTION 'Integration organization and provider identity are immutable' USING ERRCODE='23514';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
    (OLD."status" = 'REQUESTED' AND NEW."status" = 'CANCELLED') OR
    (OLD."status" = 'CANCELLED' AND NEW."status" = 'REQUESTED') OR
    (OLD."status" = 'CONNECTED' AND NEW."status" = 'DISCONNECTED') OR
    (OLD."status" = 'ERROR' AND NEW."status" = 'DISCONNECTED')
  ) THEN
    RAISE EXCEPTION 'Invalid corporate integration status transition' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_integration_status_guard
  BEFORE UPDATE ON "corporate_integration_connections"
  FOR EACH ROW EXECUTE FUNCTION guard_corporate_integration_status();
