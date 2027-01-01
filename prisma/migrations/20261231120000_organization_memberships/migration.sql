CREATE TYPE "OrganizationRole" AS ENUM ('OWNER', 'ADMIN', 'FINANCE_MANAGER', 'APPROVER', 'EMPLOYEE', 'VIEWER');
CREATE TYPE "OrganizationMemberStatus" AS ENUM ('ACTIVE', 'INVITED', 'SUSPENDED');

CREATE TABLE "organization_members" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" "OrganizationRole" NOT NULL DEFAULT 'EMPLOYEE',
  "status" "OrganizationMemberStatus" NOT NULL DEFAULT 'ACTIVE',
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_members_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "organization_members_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "organization_members_organizationId_userId_key"
  ON "organization_members"("organizationId", "userId");
CREATE INDEX "organization_members_userId_status_idx"
  ON "organization_members"("userId", "status");
CREATE INDEX "organization_members_organizationId_role_status_idx"
  ON "organization_members"("organizationId", "role", "status");

-- Backfill current workspace owners so existing customers retain access.
INSERT INTO "organization_members" ("id", "organizationId", "userId", "role", "status", "joinedAt", "createdAt", "updatedAt")
SELECT
  'legacy-owner-' || md5(o."id" || ':' || o."ownerId"),
  o."id",
  o."ownerId",
  'OWNER'::"OrganizationRole",
  'ACTIVE'::"OrganizationMemberStatus",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Organization" o
ON CONFLICT ("organizationId", "userId") DO NOTHING;
