import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  findNotifications: vi.fn(),
  countNotifications: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findMembership },
    corporateNotification: {
      findMany: mocks.findNotifications,
      count: mocks.countNotifications,
    },
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { GET } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-notification-pagination";
const user = { id: "user-notification-pagination", email: "member@example.test" };
const context = { params: Promise.resolve({ path: [organizationId, "notifications"] }) };
const request = (query = "") => new Request(
  `http://localhost/api/v1/organizations/${organizationId}/notifications${query}`,
);

describe("corporate notification pagination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-notification-pagination" });
    mocks.findMembership.mockResolvedValue({
      role: "EMPLOYEE",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.findNotifications.mockResolvedValue([]);
    mocks.countNotifications.mockResolvedValue(0);
  });

  it("uses a bounded default page size and scopes records to the recipient", async () => {
    const response = await GET(request(), context);

    expect(response.status).toBe(200);
    expect(mocks.findNotifications).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId, recipientId: user.id },
      take: 30,
    }));
  });

  it.each(["abc", "1.5", "0", "-1", "101", "1e2"])(
    "rejects malformed or out-of-range page size %s without querying notifications",
    async (limit) => {
      const response = await GET(request(`?limit=${limit}`), context);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: "INVALID_PAGE_SIZE" } });
      expect(mocks.findNotifications).not.toHaveBeenCalled();
      expect(mocks.countNotifications).not.toHaveBeenCalled();
    },
  );

  it("accepts the maximum supported page size", async () => {
    const response = await GET(request("?limit=100"), context);

    expect(response.status).toBe(200);
    expect(mocks.findNotifications).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
  });
});
