import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  findMembers: vi.fn(),
  findInvitations: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findMembership, findMany: mocks.findMembers },
    organizationInvitation: { findMany: mocks.findInvitations },
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { GET } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-list-pagination";
const user = { id: "user-list-pagination", email: "owner@example.test" };
const memberContext = { params: Promise.resolve({ path: [organizationId, "members"] }) };
const invitationContext = { params: Promise.resolve({ path: [organizationId, "invitations"] }) };
const makeMember = (id, day) => ({
  id, userId: `user-${id}`, role: "EMPLOYEE", status: "ACTIVE",
  joinedAt: new Date(`2026-01-${day}T00:00:00.000Z`),
  createdAt: new Date(`2026-01-${day}T00:00:00.000Z`),
  user: { id: `user-${id}`, name: id, email: `${id}@example.test`, imageUrl: null },
});

describe("corporate membership and invitation pagination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-owner" });
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.findMembership.mockResolvedValue({
      role: "OWNER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
  });

  it("returns a stable bounded member page and an opaque next cursor", async () => {
    mocks.findMembers.mockResolvedValue([
      makeMember("member-3", "03"), makeMember("member-2", "02"), makeMember("member-1", "01"),
    ]);
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/members?limit=2`),
      memberContext,
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.map((item) => item.id)).toEqual(["member-3", "member-2"]);
    expect(body.page).toMatchObject({ limit: 2, hasMore: true });
    expect(typeof body.page.nextCursor).toBe("string");
    expect(mocks.findMembers).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 3,
    }));
  });

  it("applies the cursor tuple to the organization-scoped invitation query", async () => {
    const cursor = Buffer.from(JSON.stringify({
      id: "invite-2", createdAt: "2026-01-02T00:00:00.000Z",
    })).toString("base64url");
    mocks.findInvitations.mockResolvedValue([]);
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/invitations?limit=10&cursor=${cursor}`),
      invitationContext,
    );

    expect(response.status).toBe(200);
    expect(mocks.findInvitations).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        organizationId,
        OR: [
          { createdAt: { lt: new Date("2026-01-02T00:00:00.000Z") } },
          { createdAt: new Date("2026-01-02T00:00:00.000Z"), id: { lt: "invite-2" } },
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 11,
    }));
    expect((await response.json()).page).toMatchObject({ limit: 10, hasMore: false, nextCursor: null });
  });

  it("denies a user from another organization before reading member or invitation data", async () => {
    mocks.findMembership.mockResolvedValue(null);

    const memberResponse = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/members`),
      memberContext,
    );
    expect(memberResponse.status).toBe(403);
    expect(await memberResponse.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findMembership).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { organizationId, userId: user.id, status: "ACTIVE" },
    }));
    expect(mocks.findMembers).not.toHaveBeenCalled();

    const invitationResponse = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/invitations`),
      invitationContext,
    );
    expect(invitationResponse.status).toBe(403);
    expect(mocks.findInvitations).not.toHaveBeenCalled();
  });

  it("denies invitation history to a non-admin member before querying it", async () => {
    mocks.findMembership.mockResolvedValue({
      role: "EMPLOYEE",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });

    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/invitations`),
      invitationContext,
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findInvitations).not.toHaveBeenCalled();
  });

  it("rejects invalid cursors and oversized page sizes before querying", async () => {
    const invalidCursor = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/members?cursor=not-a-cursor`),
      memberContext,
    );
    expect(invalidCursor.status).toBe(400);
    expect(await invalidCursor.json()).toMatchObject({ error: { code: "INVALID_CURSOR" } });
    expect(mocks.findMembers).not.toHaveBeenCalled();

    const oversized = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/invitations?limit=101`),
      invitationContext,
    );
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toMatchObject({ error: { code: "INVALID_PAGE_SIZE" } });
    expect(mocks.findInvitations).not.toHaveBeenCalled();
  });
});
