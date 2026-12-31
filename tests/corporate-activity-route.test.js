import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  getFeed: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: { organizationMember: { findFirst: mocks.findMembership } },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/corporate/activity-feed", () => ({ getCorporateActivityFeed: mocks.getFeed }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { GET } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-activity-test";
const user = { id: "user-activity-test", email: "finance@example.test" };
const context = { params: Promise.resolve({ path: [organizationId, "activity"] }) };
const request = (query = "") => new Request(
  `http://localhost/api/v1/organizations/${organizationId}/activity${query}`,
);

describe("corporate activity route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-activity-test" });
    mocks.findMembership.mockResolvedValue({
      role: "FINANCE_MANAGER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.getFeed.mockResolvedValue({
      items: [{ id: "event-1", resourceType: "expense", action: "APPROVED" }],
      page: { limit: 25, hasMore: false, nextCursor: null },
    });
  });

  it("returns a paginated organization audit feed to finance administrators", async () => {
    const response = await GET(request("?limit=25&cursor=opaque&resourceType=vendor"), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [{ id: "event-1", action: "APPROVED" }],
      page: { limit: 25, hasMore: false },
    });
    expect(mocks.getFeed).toHaveBeenCalledWith({
      organizationId, limit: 25, cursor: "opaque", resourceType: "vendor",
    });
  });

  it("denies viewers before querying audit history", async () => {
    mocks.findMembership.mockResolvedValue({
      role: "VIEWER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });

    const response = await GET(request(), context);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.getFeed).not.toHaveBeenCalled();
  });

  it("denies callers without membership before querying audit history", async () => {
    mocks.findMembership.mockResolvedValue(null);

    const response = await GET(request(), context);

    expect(response.status).toBe(403);
    expect(mocks.getFeed).not.toHaveBeenCalled();
  });
});
