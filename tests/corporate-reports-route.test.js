import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  groupBy: vi.fn(),
  findBudgets: vi.fn(),
  findDepartments: vi.fn(),
  findExpenses: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findMembership },
    expense: { groupBy: mocks.groupBy, findMany: mocks.findExpenses },
    department: { findMany: mocks.findDepartments },
    budgetPlan: { findMany: mocks.findBudgets },
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({
  requireApiUser: mocks.requireApiUser,
}));
vi.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));
vi.mock("@/lib/email/send-email", () => ({
  sendEmail: vi.fn(),
}));

import { GET, POST } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-report-test";
const user = { id: "user-report-test", email: "finance@example.test" };
const context = { params: Promise.resolve({ path: [organizationId, "reports", "overview"] }) };
const request = (period = "from=2026-01-01&to=2026-01-31") =>
  new Request(`http://localhost/api/v1/organizations/${organizationId}/reports/overview?${period}`);

describe("corporate reporting route authorization and period validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-report-test" });
    mocks.findMembership.mockResolvedValue({
      role: "FINANCE_MANAGER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.groupBy.mockResolvedValue([]);
    mocks.findBudgets.mockResolvedValue([]);
    mocks.findDepartments.mockResolvedValue([]);
    mocks.findExpenses.mockResolvedValue([]);
  });

  it("rejects a user without active membership before querying report data", async () => {
    mocks.findMembership.mockResolvedValue(null);
    const response = await GET(request(), context);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.groupBy).not.toHaveBeenCalled();
  });

  it("rejects impossible calendar dates rather than normalizing them", async () => {
    const response = await GET(request("from=2026-02-30&to=2026-03-01"), context);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_REPORT_PERIOD" } });
    expect(mocks.groupBy).not.toHaveBeenCalled();
  });

  it("rejects periods longer than the documented maximum", async () => {
    const response = await GET(request("from=2024-01-01&to=2026-01-02"), context);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "REPORT_PERIOD_TOO_LARGE" } });
    expect(mocks.groupBy).not.toHaveBeenCalled();
  });

  it("rejects a viewer attempting to change organization settings before opening a transaction", async () => {
    mocks.findMembership.mockResolvedValue({
      role: "VIEWER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    const settingsContext = { params: Promise.resolve({ path: [organizationId, "settings"] }) };
    const settingsRequest = new Request(
      `http://localhost/api/v1/organizations/${organizationId}/settings`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "settings-viewer-test" },
        body: JSON.stringify({
          name: "Example Workspace",
          currency: "USD",
          timezone: "UTC",
          fiscalYearStartMonth: 1,
          expectedVersion: 1,
          reason: "Test authorization boundary",
        }),
      },
    );

    const response = await POST(settingsRequest, settingsContext);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findMembership).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId, userId: user.id, status: "ACTIVE" },
    }));
  });

  it("denies a viewer budget creation before querying or mutating budget records", async () => {
    mocks.findMembership.mockResolvedValue({
      role: "VIEWER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    const budgetContext = { params: Promise.resolve({ path: [organizationId, "budgets"] }) };
    const budgetRequest = new Request(
      `http://localhost/api/v1/organizations/${organizationId}/budgets`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "viewer-budget-create" },
        body: JSON.stringify({
          name: "FY2026",
          fiscalYear: 2026,
          periodStart: "2026-01-01T00:00:00.000Z",
          periodEnd: "2026-12-31T00:00:00.000Z",
          totalMinor: 100000,
          allocations: [],
        }),
      },
    );

    const response = await POST(budgetRequest, budgetContext);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findBudgets).not.toHaveBeenCalled();
  });

  it("scopes budget listing to the active organization membership", async () => {
    const budgetContext = { params: Promise.resolve({ path: [organizationId, "budgets"] }) };
    const budgetRequest = new Request(`http://localhost/api/v1/organizations/${organizationId}/budgets`);

    const response = await GET(budgetRequest, budgetContext);

    expect(response.status).toBe(200);
    expect(mocks.findBudgets).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
    }));
  });

  it("rejects expense access when the caller has no active organization membership", async () => {
    mocks.findMembership.mockResolvedValue(null);
    const expenseContext = { params: Promise.resolve({ path: [organizationId, "expenses"] }) };
    const expenseRequest = new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses`);

    const response = await GET(expenseRequest, expenseContext);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findDepartments).not.toHaveBeenCalled();
    expect(mocks.findExpenses).not.toHaveBeenCalled();
  });

  it("scopes expense list queries to the authorized organization", async () => {
    const expenseContext = { params: Promise.resolve({ path: [organizationId, "expenses"] }) };
    const expenseRequest = new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses`);

    const response = await GET(expenseRequest, expenseContext);

    expect(response.status).toBe(200);
    // Expense lists no longer fetch the department directory as an unused side query.
    expect(mocks.findDepartments).not.toHaveBeenCalled();
    expect(mocks.findExpenses).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
    }));
  });

  it("scopes aggregate queries to the authorized organization and base currency", async () => {
    mocks.groupBy.mockResolvedValue([
      { status: "approved", _sum: { amountMinor: 12345n }, _count: { _all: 1 } },
      { status: "pending", _sum: { amountMinor: 500n }, _count: { _all: 1 } },
    ]);
    const response = await GET(request(), context);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.organizationId).toBe(organizationId);
    expect(body.data.currency).toBe("USD");
    expect(body.data.totals.actual.amountMinor).toBe(12345);
    expect(body.data.totals.committed.amountMinor).toBe(500);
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
  });

  it("denies a viewer from submitting an expense before querying departments", async () => {
    mocks.findMembership.mockResolvedValue({ role: "VIEWER", organization: { id: organizationId, currency: "USD", timezone: "UTC" } });
    const context = { params: Promise.resolve({ path: [organizationId, "expenses"] }) };
    const response = await POST(new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses`, {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "viewer-expense-submit" }, body: JSON.stringify({}),
    }), context);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findDepartments).not.toHaveBeenCalled();
  });

  it("denies a viewer from creating a vendor before opening a transaction", async () => {
    mocks.findMembership.mockResolvedValue({ role: "VIEWER", organization: { id: organizationId, currency: "USD", timezone: "UTC" } });
    const context = { params: Promise.resolve({ path: [organizationId, "vendors"] }) };
    const response = await POST(new Request(`http://localhost/api/v1/organizations/${organizationId}/vendors`, {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "viewer-vendor-create" }, body: JSON.stringify({}),
    }), context);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("denies a viewer from creating a project before reading department records", async () => {
    mocks.findMembership.mockResolvedValue({ role: "VIEWER", organization: { id: organizationId, currency: "USD", timezone: "UTC" } });
    const context = { params: Promise.resolve({ path: [organizationId, "projects"] }) };
    const response = await POST(new Request(`http://localhost/api/v1/organizations/${organizationId}/projects`, {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "viewer-project-create" }, body: JSON.stringify({}),
    }), context);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findDepartments).not.toHaveBeenCalled();
  });

  it("denies a viewer from requesting an external integration", async () => {
    mocks.findMembership.mockResolvedValue({ role: "VIEWER", organization: { id: organizationId, currency: "USD", timezone: "UTC" } });
    const context = { params: Promise.resolve({ path: [organizationId, "integrations"] }) };
    const response = await POST(new Request(`http://localhost/api/v1/organizations/${organizationId}/integrations`, {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "viewer-integration-request" }, body: JSON.stringify({}),
    }), context);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("rejects unauthenticated requests before organization membership lookup", async () => {
    const { UnauthorizedError } = await import("@/lib/errors");
    mocks.requireApiUser.mockRejectedValue(new UnauthorizedError("Authentication required."));
    const context = { params: Promise.resolve({ path: [organizationId, "expenses"] }) };
    const response = await GET(new Request(`http://localhost/api/v1/organizations/${organizationId}/expenses`), context);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
    expect(mocks.findMembership).not.toHaveBeenCalled();
  });

  it("exports a bounded organization-scoped CSV for finance administrators", async () => {
    mocks.findExpenses.mockResolvedValue([{
      id: "expense-1",
      expenseDate: new Date("2026-01-12T00:00:00.000Z"),
      merchant: "Office Supplies",
      category: "Equipment",
      amountMinor: 12345n,
      currency: "USD",
      status: "approved",
      businessPurpose: "Team equipment",
      department: { name: "Engineering" },
      employee: { email: "member@example.test" },
      project: { code: "PRJ-1", name: "Platform" },
      vendor: { code: "VEN-1", name: "Supplier" },
    }]);
    const exportContext = { params: Promise.resolve({ path: [organizationId, "reports", "expenses", "export.csv"] }) };
    const exportRequest = new Request(
      `http://localhost/api/v1/organizations/${organizationId}/reports/expenses/export.csv?from=2026-01-01&to=2026-01-31`,
    );

    const response = await GET(exportRequest, exportContext);
    const csv = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toContain("2026-01-01-to-2026-01-31.csv");
    expect(csv).toContain('"amount_minor"');
    expect(csv).toContain('"12345"');
    expect(csv).toContain('"Engineering"');
    expect(mocks.findExpenses).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        organizationId,
        currency: "USD",
        expenseDate: {
          gte: new Date("2026-01-01T00:00:00.000Z"),
          lt: new Date("2026-02-01T00:00:00.000Z"),
        },
      },
      take: 10001,
    }));
  });

  it("denies a viewer from exporting sensitive expense details", async () => {
    mocks.findMembership.mockResolvedValue({ role: "VIEWER", organization: { id: organizationId, currency: "USD", timezone: "UTC" } });
    const exportContext = { params: Promise.resolve({ path: [organizationId, "reports", "expenses", "export.csv"] }) };
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/reports/expenses/export.csv?from=2026-01-01&to=2026-01-31`),
      exportContext,
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.findExpenses).not.toHaveBeenCalled();
  });

  it("validates CSV export date parameters before querying expense data", async () => {
    const exportContext = { params: Promise.resolve({ path: [organizationId, "reports", "expenses", "export.csv"] }) };
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/reports/expenses/export.csv?from=2026-02-30&to=2026-03-01`),
      exportContext,
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_REPORT_PERIOD" } });
    expect(mocks.findExpenses).not.toHaveBeenCalled();
  });

  it("rejects exports above the synchronous row limit", async () => {
    mocks.findExpenses.mockResolvedValue(Array.from({ length: 10001 }, (_, index) => ({ id: `expense-${index}` })));
    const exportContext = { params: Promise.resolve({ path: [organizationId, "reports", "expenses", "export.csv"] }) };
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/reports/expenses/export.csv?from=2026-01-01&to=2026-01-31`),
      exportContext,
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "EXPORT_TOO_LARGE" } });
    expect(mocks.findExpenses).toHaveBeenCalledWith(expect.objectContaining({ take: 10001 }));
  });

  it("aggregates budget usage in PostgreSQL instead of loading matching expenses", async () => {
    mocks.findBudgets.mockResolvedValue([{
      id: "budget-1", organizationId, name: "FY2026", fiscalYear: 2026,
      periodStart: new Date("2026-01-01T00:00:00.000Z"),
      periodEnd: new Date("2026-12-31T00:00:00.000Z"),
      currency: "USD", totalMinor: 10000n, status: "ACTIVE", version: 1,
      createdById: user.id, createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      allocations: [{ id: "allocation-1", departmentId: "dept-a", allocatedMinor: 8000n, department: { name: "Engineering" } }],
      revisions: [{ version: 1, reason: "Initial", actorId: user.id, createdAt: new Date("2026-01-01T00:00:00.000Z") }],
    }]);
    mocks.groupBy.mockResolvedValue([
      { departmentId: "dept-a", status: "approved", _sum: { amountMinor: 2500n } },
      { departmentId: "dept-a", status: "pending", _sum: { amountMinor: 1000n } },
      { departmentId: "dept-b", status: "flagged", _sum: { amountMinor: 500n } },
    ]);
    const budgetContext = { params: Promise.resolve({ path: [organizationId, "budgets"] }) };
    const response = await GET(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/budgets`),
      budgetContext,
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data[0].performance).toMatchObject({
      actualMinor: 2500,
      committedMinor: 1500,
      remainingMinor: 6000,
      unallocatedActualMinor: 0,
      unallocatedCommittedMinor: 500,
    });
    expect(mocks.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      by: ["departmentId", "status"],
      where: expect.objectContaining({
        organizationId,
        currency: "USD",
        status: { in: ["approved", "pending", "in_review", "flagged"] },
      }),
    }));
    expect(mocks.findExpenses).not.toHaveBeenCalled();
  });

  it("denies financial insights to viewers before querying expense aggregates", async () => {
    mocks.findMembership.mockResolvedValue({
      role: "VIEWER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    const insightsContext = { params: Promise.resolve({ path: [organizationId, "reports", "insights"] }) };
    const insightsRequest = new Request(
      `http://localhost/api/v1/organizations/${organizationId}/reports/insights?from=2026-02-01&to=2026-02-28`,
    );
    const response = await GET(insightsRequest, insightsContext);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(mocks.groupBy).not.toHaveBeenCalled();
  });

  it("compares organization-scoped approved category spend against the prior equal-length period", async () => {
    mocks.groupBy
      .mockResolvedValueOnce([
        { category: "Travel", status: "approved", _sum: { amountMinor: 18000n }, _count: { _all: 3 } },
        { category: "Travel", status: "pending", _sum: { amountMinor: 9000n }, _count: { _all: 1 } },
      ])
      .mockResolvedValueOnce([
        { category: "Travel", status: "approved", _sum: { amountMinor: 10000n }, _count: { _all: 2 } },
      ]);
    const insightsContext = { params: Promise.resolve({ path: [organizationId, "reports", "insights"] }) };
    const insightsRequest = new Request(
      `http://localhost/api/v1/organizations/${organizationId}/reports/insights?from=2026-02-01&to=2026-02-28`,
    );
    const response = await GET(insightsRequest, insightsContext);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      type: "CATEGORY_SPEND_INCREASE",
      category: "Travel",
      current: { amountMinor: "18000", expenseCount: 3 },
      previous: { amountMinor: "10000", expenseCount: 2 },
      changePercentTenths: 800,
    });
    expect(body.meta.previousPeriod).toMatchObject({
      from: "2026-01-04",
      to: "2026-01-31",
    });
    expect(mocks.groupBy).toHaveBeenNthCalledWith(1, expect.objectContaining({
      by: ["category", "status"],
      where: expect.objectContaining({
        organizationId,
        currency: "USD",
        expenseDate: { gte: new Date("2026-02-01T00:00:00.000Z"), lt: new Date("2026-03-01T00:00:00.000Z") },
      }),
    }));
    expect(mocks.groupBy).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        organizationId,
        currency: "USD",
        expenseDate: { gte: new Date("2026-01-04T00:00:00.000Z"), lt: new Date("2026-02-01T00:00:00.000Z") },
      }),
    }));
  });

  it("rejects invalid insight dates before querying the ledger", async () => {
    const insightsContext = { params: Promise.resolve({ path: [organizationId, "reports", "insights"] }) };
    const insightsRequest = new Request(
      `http://localhost/api/v1/organizations/${organizationId}/reports/insights?from=2026-02-30&to=2026-03-01`,
    );
    const response = await GET(insightsRequest, insightsContext);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_REPORT_PERIOD" } });
    expect(mocks.groupBy).not.toHaveBeenCalled();
  });

});
