import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  groupExpenses: vi.fn(),
  findExpenses: vi.fn(),
  findDepartments: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findMembership },
    expense: { groupBy: mocks.groupExpenses, findMany: mocks.findExpenses },
    department: { findMany: mocks.findDepartments },
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { GET } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-overview-test";
const user = { id: "user-overview-test", email: "finance@example.test" };
const context = { params: Promise.resolve({ path: [organizationId, "overview"] }) };

describe("corporate overview bounded reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-overview-test" });
    mocks.findMembership.mockResolvedValue({
      role: "FINANCE_MANAGER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC", fiscalYearStartMonth: 1 },
    });
    mocks.findDepartments.mockResolvedValue([
      { id: "dept-a", name: "Engineering", budgetMinor: 100000n },
      { id: "dept-b", name: "Operations", budgetMinor: 50000n },
    ]);
    mocks.groupExpenses
      .mockResolvedValueOnce([
        { departmentId: "dept-a", _sum: { amountMinor: 25000n } },
        { departmentId: "dept-b", _sum: { amountMinor: 5000n } },
      ])
      .mockResolvedValueOnce([
        { status: "pending", _count: { id: 3 } },
        { status: "in_review", _count: { id: 2 } },
      ]);
    mocks.findExpenses.mockResolvedValue([{
      id: "expense-recent", employeeId: user.id, category: "Travel", createdAt: new Date("2026-01-10T00:00:00.000Z"),
      amountMinor: 1250n, status: "pending",
      department: { id: "dept-a", name: "Engineering" },
      employee: { name: "Finance User", email: user.email },
    }]);
  });

  it("uses database aggregates for totals and bounds the recent-expense query", async () => {
    const response = await GET(new Request(
      `http://localhost/api/v1/organizations/${organizationId}/overview?recentExpenseLimit=3&expenseStatus=pending`,
    ), context);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.summary).toMatchObject({
      totalBudget: { amountMinor: 150000, currency: "USD" },
      totalSpent: { amountMinor: 30000, currency: "USD" },
      remainingBudget: { amountMinor: 120000, currency: "USD" },
      pendingApprovalCount: 5,
    });
    expect(body.departments).toEqual(expect.arrayContaining([
      expect.objectContaining({ departmentId: "dept-a", spentAmount: { amountMinor: 25000, currency: "USD" } }),
      expect.objectContaining({ departmentId: "dept-b", spentAmount: { amountMinor: 5000, currency: "USD" } }),
    ]));
    expect(body.recentExpenses).toHaveLength(1);
    expect(mocks.groupExpenses).toHaveBeenNthCalledWith(1, expect.objectContaining({
      by: ["departmentId"],
      where: expect.objectContaining({ organizationId, currency: "USD", status: "approved" }),
    }));
    expect(mocks.groupExpenses).toHaveBeenNthCalledWith(2, expect.objectContaining({
      by: ["status"],
      where: { organizationId, status: { in: ["pending", "in_review"] } },
    }));
    expect(mocks.findExpenses).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId, status: "pending" },
      take: 3,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }));
  });

  it("rejects a recent-expense limit outside the supported bound before querying", async () => {
    const response = await GET(new Request(
      `http://localhost/api/v1/organizations/${organizationId}/overview?recentExpenseLimit=51`,
    ), context);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_PAGE_SIZE" } });
    expect(mocks.findExpenses).not.toHaveBeenCalled();
    expect(mocks.groupExpenses).not.toHaveBeenCalled();
  });

  it("rejects unsafe aggregate amounts instead of rounding dashboard totals", async () => {
    mocks.groupExpenses.mockReset();
    mocks.groupExpenses
      .mockResolvedValueOnce([{ departmentId: "dept-a", _sum: { amountMinor: BigInt(Number.MAX_SAFE_INTEGER) + 1n } }])
      .mockResolvedValueOnce([]);
    const response = await GET(new Request(
      `http://localhost/api/v1/organizations/${organizationId}/overview`,
    ), context);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: "AMOUNT_OUT_OF_RANGE" } });
  });
});
