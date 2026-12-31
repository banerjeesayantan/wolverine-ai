CREATE TYPE "OrganizationInvitationRole" AS ENUM ('ADMIN', 'FINANCE_MANAGER', 'APPROVER', 'EMPLOYEE', 'VIEWER');

CREATE TABLE "organization_invitations" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" "OrganizationInvitationRole" NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "invitedById" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organization_invitations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organization_invitations_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "organization_invitations_invitedById_fkey"
    FOREIGN KEY ("invitedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "organization_invitations_tokenHash_key"
  ON "organization_invitations"("tokenHash");
CREATE INDEX "organization_invitations_organizationId_email_createdAt_idx"
  ON "organization_invitations"("organizationId", "email", "createdAt");
CREATE INDEX "organization_invitations_organizationId_expiresAt_idx"
  ON "organization_invitations"("organizationId", "expiresAt");
