import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  findPolicy: vi.fn(),
  createPolicy: vi.fn(),
  updatePolicy: vi.fn(),
  deleteStages: vi.fn(),
  createStages: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findMembership },
    corporateApprovalPolicy: {
      findUnique: mocks.findPolicy,
    },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { GET, POST } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-approval-policy";
const user = { id: "admin-approval-policy", email: "admin@example.test" };
const context = { params: Promise.resolve({ path: [organizationId, "policies", "approvals"] }) };
const stages = [
  { sequence: 1, requiredRole: "APPROVER", label: "Department review" },
  { sequence: 2, requiredRole: "FINANCE_MANAGER", label: "Finance review" },
];

describe("corporate staged approval policy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-approval-policy" });
    mocks.findMembership.mockResolvedValue({
      role: "ADMIN",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.findPolicy.mockResolvedValue(null);
    mocks.transaction.mockImplementation(async (callback) => callback({
      corporateApprovalPolicy: { create: mocks.createPolicy, updateMany: mocks.updatePolicy, findUnique: mocks.findPolicy },
      corporateApprovalPolicyStage: { deleteMany: mocks.deleteStages, createMany: mocks.createStages },
    }));
    mocks.createPolicy.mockResolvedValue({
      id: "policy-1",
      organizationId,
      version: 1,
      updatedAt: new Date("2026-12-31T00:00:00.000Z"),
      stages: stages.map((stage) => ({ ...stage, id: `stage-${stage.sequence}` })),
    });
    mocks.updatePolicy.mockResolvedValue({ count: 1 });
    mocks.createStages.mockResolvedValue({ count: 2 });
  });

  it("returns an explicit unconfigured policy", async () => {
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/policies/approvals`),
      context,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { organizationId, version: 0, stages: [] },
    });
  });

  it("creates ordered, role-based stages with optimistic version zero", async () => {
    const response = await POST(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/policies/approvals`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: 0, stages: [
          { requiredRole: "APPROVER", label: "Department review" },
          { requiredRole: "FINANCE_MANAGER", label: "Finance review" },
        ] }),
      }),
      context,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { version: 1, stages } });
    expect(mocks.createPolicy).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        organizationId,
        createdById: user.id,
        updatedById: user.id,
        stages: { create: [
          { sequence: 1, requiredRole: "APPROVER", label: "Department review" },
          { sequence: 2, requiredRole: "FINANCE_MANAGER", label: "Finance review" },
        ] },
      }),
    }));
  });

  it("rejects stale policy versions before mutating", async () => {
    mocks.findPolicy.mockResolvedValue({ id: "policy-existing", version: 3 });
    const response = await POST(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/policies/approvals`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: 2, stages }),
      }),
      context,
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "VERSION_CONFLICT" } });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("does not expose approval policy to employee roles", async () => {
    mocks.findMembership.mockResolvedValue({
      role: "EMPLOYEE",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/policies/approvals`),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.findPolicy).not.toHaveBeenCalled();
  });
});
