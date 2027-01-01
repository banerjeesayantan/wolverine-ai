import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  txFindFirst: vi.fn(),
  updateMany: vi.fn(),
  createEvent: vi.fn(),
  activeAssignment: vi.fn(),
  ownedProject: vi.fn(),
  organizationFindFirst: vi.fn(),
  organizationUpdateMany: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findFirst },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { POST } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-membership-lifecycle";
const actor = { id: "user-admin", email: "admin@example.test" };
const member = {
  id: "member-1", organizationId, userId: "user-target",
  role: "EMPLOYEE", status: "SUSPENDED",
};

function makeRequest(action) {
  return new Request(
    `http://localhost/api/v1/organizations/${organizationId}/members/${member.id}/${action}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  );
}

const context = (action) => ({
  params: Promise.resolve({ path: [organizationId, "members", member.id, action] }),
});

describe("corporate membership lifecycle route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user: actor, clerkUserId: "clerk-admin" });
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.findFirst.mockResolvedValue({
      role: "ADMIN",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.txFindFirst.mockResolvedValue(member);
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.createEvent.mockResolvedValue({ id: "event-1" });
    mocks.transaction.mockImplementation(async (callback) => callback({
      organizationMember: {
        findFirst: mocks.txFindFirst,
        updateMany: mocks.updateMany,
      },
      corporateApprovalAssignment: { findFirst: mocks.activeAssignment },
      corporateProject: { findFirst: mocks.ownedProject },
      organization: { findFirst: mocks.organizationFindFirst, updateMany: mocks.organizationUpdateMany },
      corporateMembershipEvent: { create: mocks.createEvent },
    }));
  });

  it("reactivates a suspended member and writes the audit event in the same transaction", async () => {
    mocks.txFindFirst
      .mockResolvedValueOnce(member)
      .mockResolvedValueOnce({ ...member, status: "ACTIVE" });

    const response = await POST(makeRequest("reactivate"), context("reactivate"));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: member.id, status: "ACTIVE" } });
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: member.id, organizationId, status: "SUSPENDED" },
      data: { status: "ACTIVE" },
    });
    expect(mocks.createEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId, actorId: actor.id, targetUserId: member.userId,
        action: "MEMBER_REACTIVATED",
        snapshot: { role: "EMPLOYEE", previousStatus: "SUSPENDED", status: "ACTIVE" },
      }),
    });
  });

  it("rejects reactivation when the member is already active", async () => {
    mocks.txFindFirst.mockResolvedValue({ ...member, status: "ACTIVE" });

    const response = await POST(makeRequest("reactivate"), context("reactivate"));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "MEMBER_NOT_SUSPENDED" } });
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });

  it("does not write an audit event when a concurrent transition wins", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    const response = await POST(makeRequest("reactivate"), context("reactivate"));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "MEMBER_CHANGED_CONCURRENTLY" } });
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });

  it("denies viewers before opening a membership mutation transaction", async () => {
    mocks.findFirst.mockResolvedValue({
      role: "VIEWER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });

    const response = await POST(makeRequest("reactivate"), context("reactivate"));

    expect(response.status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("blocks reactivation of the organization owner", async () => {
    mocks.txFindFirst.mockResolvedValue({ ...member, role: "OWNER" });

    const response = await POST(makeRequest("reactivate"), context("reactivate"));

    expect(response.status).toBe(404);
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });
  it("removes access without deleting membership history and records the reason", async () => {
    mocks.txFindFirst.mockResolvedValueOnce({ ...member, status: "ACTIVE" }).mockResolvedValueOnce({ ...member, status: "REMOVED" });
    mocks.activeAssignment.mockResolvedValue(null);
    mocks.ownedProject.mockResolvedValue(null);
    const request = new Request(`http://localhost/api/v1/organizations/${organizationId}/members/${member.id}/remove`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "Employment ended" }),
    });
    const response = await POST(request, context("remove"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: member.id, status: "REMOVED" } });
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: member.id, organizationId, status: "ACTIVE", role: "EMPLOYEE" },
      data: { status: "REMOVED" },
    });
    expect(mocks.createEvent).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "MEMBER_REMOVED", reason: "Employment ended", targetUserId: member.userId,
    }) });
  });

  it("blocks owner removal until an explicit ownership transfer occurs", async () => {
    mocks.txFindFirst.mockResolvedValue({ ...member, role: "OWNER" });
    const request = new Request(`http://localhost/api/v1/organizations/${organizationId}/members/${member.id}/remove`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "Transfer" }),
    });
    const response = await POST(request, context("remove"));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "OWNER_TRANSFER_REQUIRED" } });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("blocks removal while active approval assignments remain", async () => {
    mocks.txFindFirst.mockResolvedValue({ ...member, status: "ACTIVE" });
    mocks.activeAssignment.mockResolvedValue({ id: "assignment-1" });
    const request = new Request(`http://localhost/api/v1/organizations/${organizationId}/members/${member.id}/remove`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "Offboarding" }),
    });
    const response = await POST(request, context("remove"));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "MEMBER_HAS_ACTIVE_APPROVALS" } });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
  it("transfers ownership atomically and retains the previous owner as an admin", async () => {
    mocks.findFirst.mockResolvedValue({
      role: "OWNER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.organizationFindFirst.mockResolvedValueOnce({ id: organizationId, ownerId: actor.id }).mockResolvedValueOnce(null);
    mocks.organizationUpdateMany.mockResolvedValue({ count: 1 });
    mocks.txFindFirst.mockResolvedValue({ ...member, status: "ACTIVE", role: "ADMIN" });
    const request = new Request(`http://localhost/api/v1/organizations/${organizationId}/members/${member.id}/transfer-ownership`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "Leadership transition" }),
    });
    const response = await POST(request, context("transfer-ownership"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { previousOwnerId: actor.id, ownerId: member.userId } });
    expect(mocks.updateMany).toHaveBeenNthCalledWith(1, {
      where: { organizationId, userId: actor.id, role: "OWNER", status: "ACTIVE" },
      data: { role: "ADMIN" },
    });
    expect(mocks.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: member.id, organizationId, userId: member.userId, role: "ADMIN", status: "ACTIVE" },
      data: { role: "OWNER" },
    });
    expect(mocks.organizationUpdateMany).toHaveBeenCalledWith({
      where: { id: organizationId, ownerId: actor.id }, data: { ownerId: member.userId },
    });
    expect(mocks.createEvent).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "OWNER_TRANSFERRED", targetUserId: member.userId, reason: "Leadership transition",
    }) });
  });

  it("allows only the current owner to transfer ownership", async () => {
    const response = await POST(makeRequest("transfer-ownership"), context("transfer-ownership"));
    expect(response.status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

});
