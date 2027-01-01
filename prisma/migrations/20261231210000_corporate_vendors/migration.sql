CREATE TYPE "CorporateVendorStatus" AS ENUM ('ACTIVE','INACTIVE','UNDER_REVIEW','BLOCKED');
CREATE TYPE "CorporateVendorRiskLevel" AS ENUM ('LOW','MEDIUM','HIGH');

ALTER TABLE "Expense" ADD COLUMN "vendorId" TEXT;

CREATE TABLE "corporate_vendors" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "legalName" VARCHAR(200),
  "category" VARCHAR(80) NOT NULL,
  "email" VARCHAR(320),
  "phone" VARCHAR(50),
  "website" VARCHAR(2048),
  "paymentTermsDays" INTEGER NOT NULL DEFAULT 30,
  "defaultCurrency" VARCHAR(3) NOT NULL,
  "status" "CorporateVendorStatus" NOT NULL DEFAULT 'ACTIVE',
  "riskLevel" "CorporateVendorRiskLevel" NOT NULL DEFAULT 'LOW',
  "version" INTEGER NOT NULL DEFAULT 1,
  "idempotencyKey" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "updatedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "corporate_vendors_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_vendors_org_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "corporate_vendors_creator_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_vendors_updater_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_vendors_code_check" CHECK (length(trim("code")) > 0),
  CONSTRAINT "corporate_vendors_name_check" CHECK (length(trim("name")) > 0),
  CONSTRAINT "corporate_vendors_category_check" CHECK (length(trim("category")) > 0),
  CONSTRAINT "corporate_vendors_terms_check" CHECK ("paymentTermsDays" BETWEEN 0 AND 365),
  CONSTRAINT "corporate_vendors_version_check" CHECK ("version" > 0),
  CONSTRAINT "corporate_vendors_currency_check" CHECK ("defaultCurrency" ~ '^[A-Z]{3}$')
);

CREATE TABLE "corporate_vendor_events" (
  "id" TEXT NOT NULL,
  "vendorId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "version" INTEGER NOT NULL,
  "snapshot" JSONB NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "corporate_vendor_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "corporate_vendor_events_vendor_fkey" FOREIGN KEY ("vendorId") REFERENCES "corporate_vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_vendor_events_actor_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "corporate_vendor_events_version_check" CHECK ("version" > 0)
);

CREATE UNIQUE INDEX "corporate_vendors_org_code_key" ON "corporate_vendors"("organizationId","code");
CREATE UNIQUE INDEX "corporate_vendors_org_idempotency_key" ON "corporate_vendors"("organizationId","idempotencyKey");
CREATE INDEX "corporate_vendors_org_status_category_idx" ON "corporate_vendors"("organizationId","status","category");
CREATE UNIQUE INDEX "corporate_vendor_events_vendor_version_key" ON "corporate_vendor_events"("vendorId","version");
CREATE UNIQUE INDEX "corporate_vendor_events_vendor_idempotency_key" ON "corporate_vendor_events"("vendorId","idempotencyKey");
CREATE INDEX "corporate_vendor_events_vendor_created_idx" ON "corporate_vendor_events"("vendorId","createdAt");
CREATE INDEX "Expense_org_vendor_date_idx" ON "Expense"("organizationId","vendorId","expenseDate");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_vendor_fkey" FOREIGN KEY ("vendorId") REFERENCES "corporate_vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE FUNCTION enforce_corporate_vendor_tenant() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."organizationId" <> OLD."organizationId" THEN
    RAISE EXCEPTION 'Vendor organization ownership is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId"=NEW."organizationId" AND m."userId"=NEW."createdById" AND m."status"='ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Vendor creator must be an active member of the same organization' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "organization_members" m
    WHERE m."organizationId"=NEW."organizationId" AND m."userId"=NEW."updatedById" AND m."status"='ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Vendor updater must be an active member of the same organization' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_vendor_tenant_guard BEFORE INSERT OR UPDATE OF "organizationId","createdById","updatedById" ON "corporate_vendors" FOR EACH ROW EXECUTE FUNCTION enforce_corporate_vendor_tenant();

CREATE FUNCTION enforce_corporate_expense_vendor_tenant() RETURNS trigger AS $$
BEGIN
  IF NEW."vendorId" IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(NEW."vendorId"));
  END IF;
  IF NEW."vendorId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "corporate_vendors" v
    WHERE v."id"=NEW."vendorId" AND v."organizationId"=NEW."organizationId" AND v."status"='ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Expense vendor must be active and belong to the same organization' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_expense_vendor_tenant_guard BEFORE INSERT OR UPDATE OF "organizationId","vendorId" ON "Expense" FOR EACH ROW EXECUTE FUNCTION enforce_corporate_expense_vendor_tenant();

CREATE FUNCTION enforce_corporate_vendor_event_tenant() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "corporate_vendors" v
    JOIN "organization_members" m ON m."organizationId"=v."organizationId"
    WHERE v."id"=NEW."vendorId" AND m."userId"=NEW."actorId" AND m."status"='ACTIVE'
  ) THEN
    RAISE EXCEPTION 'Vendor event actor must be an active member of the vendor organization' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_vendor_event_tenant_guard BEFORE INSERT OR UPDATE OF "vendorId","actorId" ON "corporate_vendor_events" FOR EACH ROW EXECUTE FUNCTION enforce_corporate_vendor_event_tenant();

CREATE FUNCTION prevent_corporate_vendor_event_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Corporate vendor events are immutable' USING ERRCODE='23514';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER corporate_vendor_event_immutable BEFORE UPDATE OR DELETE ON "corporate_vendor_events" FOR EACH ROW EXECUTE FUNCTION prevent_corporate_vendor_event_mutation();
