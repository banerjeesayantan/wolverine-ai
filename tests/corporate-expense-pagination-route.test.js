import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  findExpenses: vi.fn(),
  findExpenseFirst: vi.fn(),
  groupExpenses: vi.fn(),
  findDepartments: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findMembership },
    expense: {
      findMany: mocks.findExpenses,
      findFirst: mocks.findExpenseFirst,
      groupBy: mocks.groupExpenses,
    },
    department: { findMany: mocks.findDepartments },
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { GET } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-pagination-test";
const user = { id: "user-pagination-test", email: "finance@example.test" };
const context = { params: Promise.resolve({ path: [organizationId, "expenses"] }) };
const expense = (id) => ({
  id,
  organizationId,
  employeeId: user.id,
  departmentId: "dept-a",
  amountMinor: 100n,
  currency: "USD",
  status: "approved",
  merchant: "Flight",
  category: "Travel",
  businessPurpose: "Customer meeting",
  expenseDate: new Date("2026-01-10T00:00:00.000Z"),
  createdAt: new Date("2026-01-11T00:00:00.000Z"),
  updatedAt: new Date("2026-01-11T00:00:00.000Z"),
  version: 1,
  department: { id: "dept-a", name: "Engineering" },
  employee: { id: user.id, name: "Finance User", email: user.email },
  vendor: null,
  receipt: null,
  approvalAssignments: [],
  policyVersion: 1,
  policyFlags: [],
});

describe("corporate expense cursor pagination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-pagination-test" });
    mocks.findMembership.mockResolvedValue({
      role: "FINANCE_MANAGER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.findExpenses.mockResolvedValue([]);
    mocks.findExpenseFirst.mockResolvedValue(null);
    mocks.groupExpenses.mockResolvedValue([
      { status: "approved", _sum: { amountMinor: 300n }, _count: { id: 3 } },
    ]);
    mocks.findDepartments.mockResolvedValue([]);
  });

  it("bounds reads, returns a stable next cursor, and keeps totals database-aggregated", async () => {
    mocks.findExpenses.mockResolvedValue([expense("expense-3"), expense("expense-2"), expense("expense-1")]);
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses?limit=2&status=approved&q=flight&departmentId=dept-a`),
      context,
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toHaveLength(2);
    expect(body.page).toEqual({ nextCursor: "expense-2", total: 3 });
    expect(body.summary).toMatchObject({ submittedMinor: 300, approvedCount: 3 });
    expect(mocks.findExpenses).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        organizationId,
        departmentId: "dept-a",
        status: "approved",
        OR: expect.arrayContaining([
          { merchant: { contains: "flight", mode: "insensitive" } },
        ]),
      }),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 3,
    }));
    expect(mocks.groupExpenses).toHaveBeenCalledWith(expect.objectContaining({
      by: ["status"],
      where: expect.objectContaining({ organizationId, status: "approved" }),
    }));
  });

  it("defaults to a bounded page size when limit is omitted", async () => {
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses`),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.findExpenses).toHaveBeenCalledWith(expect.objectContaining({ take: 51 }));
  });

  it("uses an organization-verified cursor for the next page", async () => {
    mocks.findExpenseFirst.mockResolvedValue({ id: "expense-2" });
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses?limit=2&cursor=expense-2`),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.findExpenseFirst).toHaveBeenCalledWith({
      where: { id: "expense-2", organizationId },
      select: { id: true },
    });
    expect(mocks.findExpenses).toHaveBeenCalledWith(expect.objectContaining({
      cursor: { id: "expense-2" },
      skip: 1,
    }));
  });

  it("rejects a cursor that does not belong to the organization", async () => {
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses?cursor=foreign-expense`),
      context,
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_CURSOR" } });
    expect(mocks.findExpenses).not.toHaveBeenCalled();
  });

  it("rejects page sizes outside the supported bound", async () => {
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses?limit=101`),
      context,
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_PAGE_SIZE" } });
    expect(mocks.findExpenses).not.toHaveBeenCalled();
  });
  it("rejects department money values that cannot be represented exactly as API integers", async () => {
    mocks.findDepartments.mockResolvedValue([{
      id: "dept-a", name: "Engineering", budgetMinor: BigInt(Number.MAX_SAFE_INTEGER) + 1n,
    }]);
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/departments`),
      { params: Promise.resolve({ path: [organizationId, "departments"] }) },
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: "AMOUNT_OUT_OF_RANGE" } });
  });

  it("rejects recent overview expense amounts that would lose integer precision", async () => {
    mocks.findExpenses.mockResolvedValue([{
      ...expense("expense-large"),
      amountMinor: BigInt(Number.MAX_SAFE_INTEGER) + 1n,
    }]);
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/overview`),
      { params: Promise.resolve({ path: [organizationId, "overview"] }) },
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { code: "AMOUNT_OUT_OF_RANGE" } });
  });

});