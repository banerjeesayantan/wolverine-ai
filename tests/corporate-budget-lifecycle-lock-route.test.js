import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  membership: vi.fn(),
  departmentCount: vi.fn(),
  transaction: vi.fn(),
  queryRaw: vi.fn(),
  planFindFirst: vi.fn(),
  planFindUnique: vi.fn(),
  planUpdateMany: vi.fn(),
  allocationDeleteMany: vi.fn(),
  allocationCreateMany: vi.fn(),
  revisionCreate: vi.fn(),
  order: [],
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.membership },
    department: { count: mocks.departmentCount },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { POST } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-budget-lock";
const planId = "budget-plan-lock";
const actor = { id: "finance-admin", email: "finance@example.test" };
const now = new Date("2026-01-01T00:00:00.000Z");
const allocations = [{ id: "allocation-1", departmentId: "dept-1", allocatedMinor: 5000n, department: { name: "Engineering" } }];
const plan = (status = "DRAFT") => ({
  id: planId, organizationId, name: "Annual plan", fiscalYear: 2026,
  periodStart: new Date("2026-01-01T00:00:00.000Z"),
  periodEnd: new Date("2026-12-31T00:00:00.000Z"),
  currency: "USD", totalMinor: 10000n, status, version: 1,
  createdById: actor.id, createdAt: now, updatedAt: now,
  allocations, revisions: [],
});

function setupTransaction(status) {
  let stateReads = 0;
  mocks.planFindFirst.mockImplementation(async () => {
    mocks.order.push("state-read");
    stateReads += 1;
    if (status === "DRAFT" && stateReads > 1) return null; // no overlapping active plan
    return plan(status);
  });
  mocks.planFindUnique.mockResolvedValue(plan(status === "DRAFT" ? "ACTIVE" : "CLOSED"));
  mocks.planUpdateMany.mockResolvedValue({ count: 1 });
  mocks.allocationDeleteMany.mockResolvedValue({ count: 1 });
  mocks.allocationCreateMany.mockResolvedValue({ count: 1 });
  mocks.revisionCreate.mockResolvedValue({ id: "revision-1" });
  mocks.queryRaw.mockImplementation(async () => {
    mocks.order.push("lock");
    return [];
  });
  mocks.transaction.mockImplementation(async (callback) => callback({
    $queryRaw: mocks.queryRaw,
    budgetPlan: { findFirst: mocks.planFindFirst, findUnique: mocks.planFindUnique, updateMany: mocks.planUpdateMany },
    budgetPlanAllocation: { deleteMany: mocks.allocationDeleteMany, createMany: mocks.allocationCreateMany },
    budgetRevision: { create: mocks.revisionCreate },
  }));
}

function makeRequest(action) {
  const body = action === "revise"
    ? {
        name: "Annual plan revised", fiscalYear: 2026,
        periodStart: "2026-01-01T00:00:00.000Z", periodEnd: "2026-12-31T00:00:00.000Z",
        totalMinor: 10000, allocations: [{ departmentId: "dept-1", allocatedMinor: 5000 }],
        reason: "Updated plan", expectedVersion: 1,
      }
    : { reason: action === "activate" ? "Activate plan" : "Close plan", expectedVersion: 1 };
  return new Request(`http://localhost/api/v1/organizations/${organizationId}/budgets/${planId}/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": `budget-${action}-key` },
    body: JSON.stringify(body),
  });
}

const context = (action) => ({ params: Promise.resolve({ path: [organizationId, "budgets", planId, action] }) });

describe("corporate budget lifecycle lock ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.order.length = 0;
    mocks.requireApiUser.mockResolvedValue({ user: actor, clerkUserId: "clerk-finance-admin" });
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.membership.mockResolvedValue({
      role: "OWNER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.departmentCount.mockResolvedValue(1);
  });

  it.each([
    ["revise", "DRAFT"],
    ["activate", "DRAFT"],
    ["close", "ACTIVE"],
  ])("%s acquires the organization lock before reading the budget plan", async (action, status) => {
    setupTransaction(status);

    const response = await POST(makeRequest(action), context(action));

    expect(response.status).toBe(200);
    expect(mocks.queryRaw).toHaveBeenCalledOnce();
    expect(mocks.order.indexOf("lock")).toBeGreaterThanOrEqual(0);
    expect(mocks.order.indexOf("lock")).toBeLessThan(mocks.order.indexOf("state-read"));
    expect(mocks.planFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: planId, organizationId },
    }));
    expect(mocks.revisionCreate).toHaveBeenCalledOnce();
  });
});
