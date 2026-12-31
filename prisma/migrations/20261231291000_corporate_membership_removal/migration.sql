-- Keep membership rows and user references intact; removal is a reversible, auditable lifecycle state.
ALTER TYPE "OrganizationMemberStatus" ADD VALUE IF NOT EXISTS 'REMOVED';
