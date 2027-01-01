import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  findSnapshot: vi.fn(),
  findSnapshots: vi.fn(),
  groupBy: vi.fn(),
  persistSnapshot: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findMembership },
    corporateReportSnapshot: {
      findFirst: mocks.findSnapshot,
      findMany: mocks.findSnapshots,
    },
    expense: { groupBy: mocks.groupBy },
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({
  requireApiUser: mocks.requireApiUser,
}));
vi.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));
vi.mock("@/lib/corporate/report-snapshot-service", () => ({
  persistCorporateReportSnapshot: mocks.persistSnapshot,
}));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { GET, POST } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-snapshot-test";
const user = { id: "user-snapshot-test", email: "finance@example.test" };
const membership = (role = "FINANCE_MANAGER") => ({
  role,
  organization: { id: organizationId, currency: "USD", timezone: "UTC" },
});
const context = (...path) => ({ params: Promise.resolve({ path: [organizationId, ...path] }) });
const getRequest = (suffix = "") => new Request(
  `http://localhost/api/v1/organizations/${organizationId}/reports/snapshots${suffix}`,
);
const postRequest = (reportKey = "overview", body = { from: "2026-01-01", to: "2026-01-31" }) => new Request(
  `http://localhost/api/v1/organizations/${organizationId}/reports/snapshots/${reportKey}`,
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
);

describe("corporate report snapshot API authorization and tenancy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-snapshot-test" });
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.findMembership.mockResolvedValue(membership());
    mocks.findSnapshot.mockResolvedValue(null);
    mocks.findSnapshots.mockResolvedValue([]);
    mocks.groupBy.mockResolvedValue([]);
    mocks.persistSnapshot.mockResolvedValue({
      id: "snapshot-created",
      organizationId,
      reportKey: "overview",
      periodStart: new Date("2026-01-01T00:00:00.000Z"),
      periodEnd: new Date("2026-02-01T00:00:00.000Z"),
      currency: "USD",
      payload: { totals: {} },
      payloadSha256: "a".repeat(64),
      generatedById: user.id,
      generatedAt: new Date("2026-02-01T00:00:00.000Z"),
    });
  });

  it("rejects callers without active organization membership before reading snapshots", async () => {
    mocks.findMembership.mockResolvedValue(null);

    const response = await GET(getRequest(), context("reports", "snapshots"));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findSnapshots).not.toHaveBeenCalled();
    expect(mocks.findSnapshot).not.toHaveBeenCalled();
  });

  it("scopes snapshot detail lookup to the authorized organization", async () => {
    const response = await GET(
      getRequest("/snapshot-from-another-org"),
      context("reports", "snapshots", "snapshot-from-another-org"),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(mocks.findSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "snapshot-from-another-org", organizationId },
    }));
  });

  it("returns bounded metadata-only pages scoped to the active organization", async () => {
    const generatedAt = new Date("2026-02-01T00:00:00.000Z");
    mocks.findSnapshots.mockResolvedValue([
      { id: "snapshot-1", organizationId, reportKey: "overview", generatedAt },
      { id: "snapshot-2", organizationId, reportKey: "overview", generatedAt: new Date("2026-01-31T00:00:00.000Z") },
    ]);

    const response = await GET(getRequest("?limit=1&reportKey=overview"), context("reports", "snapshots"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).not.toHaveProperty("payload");
    expect(body.page).toMatchObject({ limit: 1, hasMore: true });
    expect(body.page.nextCursor).toEqual(expect.any(String));
    expect(mocks.findSnapshots).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId, reportKey: "overview" },
      take: 2,
      orderBy: [{ generatedAt: "desc" }, { id: "desc" }],
    }));
  });

  it("rejects invalid page sizes and cursors before querying the database", async () => {
    const invalidLimit = await GET(getRequest("?limit=101"), context("reports", "snapshots"));
    expect(invalidLimit.status).toBe(400);
    expect(await invalidLimit.json()).toMatchObject({ error: { code: "INVALID_PAGE_SIZE" } });

    const invalidCursor = await GET(getRequest("?cursor=not-a-valid-json-cursor"), context("reports", "snapshots"));
    expect(invalidCursor.status).toBe(400);
    expect(await invalidCursor.json()).toMatchObject({ error: { code: "INVALID_CURSOR" } });
    expect(mocks.findSnapshots).not.toHaveBeenCalled();
  });

  it.each(["VIEWER", "EMPLOYEE", "APPROVER"])(
    "denies %s from generating snapshots before parsing or aggregating the request",
    async (role) => {
      mocks.findMembership.mockResolvedValue(membership(role));

      const response = await POST(postRequest(), context("reports", "snapshots", "overview"));

      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
      expect(mocks.groupBy).not.toHaveBeenCalled();
      expect(mocks.persistSnapshot).not.toHaveBeenCalled();
    },
  );

  it("rejects client-supplied report payloads and totals", async () => {
    const response = await POST(
      postRequest("overview", { from: "2026-01-01", to: "2026-01-31", payload: { totals: { actualMinor: 999999 } } }),
      context("reports", "snapshots", "overview"),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_REQUEST" } });
    expect(mocks.groupBy).not.toHaveBeenCalled();
    expect(mocks.persistSnapshot).not.toHaveBeenCalled();
  });

  it("generates the report server-side and stores an inclusive UTC date range", async () => {
    const response = await POST(postRequest(), context("reports", "snapshots", "overview"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.id).toBe("snapshot-created");
    expect(mocks.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      by: ["status"],
      where: expect.objectContaining({
        organizationId,
        currency: "USD",
        expenseDate: {
          gte: new Date("2026-01-01T00:00:00.000Z"),
          lt: new Date("2026-02-01T00:00:00.000Z"),
        },
      }),
    }));
    expect(mocks.persistSnapshot).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      organizationId,
      reportKey: "overview",
      periodStart: new Date("2026-01-01T00:00:00.000Z"),
      periodEnd: new Date("2026-02-01T00:00:00.000Z"),
      currency: "USD",
      generatedById: user.id,
    }));
  });
});
