import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { id: "proposer-1", email: "employee@example.test" },
  role: "EMPLOYEE",
  membership: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  budgetFindFirst: vi.fn(),
  departmentCount: vi.fn(),
  proposalUpsert: vi.fn(),
  proposalFindFirst: vi.fn(),
  proposalFindMany: vi.fn(),
  proposalUpdateMany: vi.fn(),
  budgetUpdateMany: vi.fn(),
  allocationDeleteMany: vi.fn(),
  allocationCreateMany: vi.fn(),
  revisionCreate: vi.fn(),
  queryRaw: vi.fn(),
  transaction: vi.fn(),
}));

const tx = {
  $queryRaw: (...args) => mocks.queryRaw(...args),
  corporateAIActionProposal: {
    findFirst: (...args) => mocks.proposalFindFirst(...args),
    updateMany: (...args) => mocks.proposalUpdateMany(...args),
  },
  budgetPlan: {
    findFirst: (...args) => mocks.budgetFindFirst(...args),
    updateMany: (...args) => mocks.budgetUpdateMany(...args),
  },
  department: { count: (...args) => mocks.departmentCount(...args) },
  budgetPlanAllocation: {
    deleteMany: (...args) => mocks.allocationDeleteMany(...args),
    createMany: (...args) => mocks.allocationCreateMany(...args),
  },
  budgetRevision: { create: (...args) => mocks.revisionCreate(...args) },
};

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.membership },
    budgetPlan: { findFirst: mocks.budgetFindFirst },
    department: { count: mocks.departmentCount },
    corporateAIActionProposal: {
      upsert: mocks.proposalUpsert,
      findFirst: mocks.proposalFindFirst,
      findMany: mocks.proposalFindMany,
      updateMany: mocks.proposalUpdateMany,
    },
    $transaction: (...args) => mocks.transaction(...args),
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { POST } from "@/app/api/v1/organizations/[[...path]]/route";
import { hashCorporateAIActionPayload } from "@/lib/corporate/ai-action-proposals";

const organizationId = "org-ai-action-test";
const budgetId = "budget-ai-action-test";
const baseProposal = {
  id: "proposal-1",
  organizationId,
  actionType: "BUDGET_ALLOCATION_ADJUSTMENT",
  status: "PENDING",
  targetId: budgetId,
  expectedVersion: 3,
  payload: { allocations: [{ departmentId: "dept-1", allocatedMinor: 2000 }] },
  payloadHash: hashCorporateAIActionPayload({
    actionType: "BUDGET_ALLOCATION_ADJUSTMENT", budgetPlanId: budgetId, expectedVersion: 3,
    payload: { allocations: [{ departmentId: "dept-1", allocatedMinor: 2000 }] }, reason: "Rebalance department budgets",
  }),
  reason: "Rebalance department budgets",
  idempotencyKey: "ai-action-create-1",
  proposedById: "proposer-1",
  decidedById: null,
  decisionReason: null,
  expiresAt: new Date("2027-01-08T00:00:00.000Z"),
  executedAt: null,
  createdAt: new Date("2027-01-01T00:00:00.000Z"),
  updatedAt: new Date("2027-01-01T00:00:00.000Z"),
};
const budget = {
  id: budgetId, organizationId, version: 3, totalMinor: 5000n,
  status: "DRAFT", name: "FY2027", fiscalYear: 2027,
  periodStart: new Date("2027-01-01T00:00:00.000Z"),
  periodEnd: new Date("2027-12-31T00:00:00.000Z"),
  currency: "USD", allocations: [],
};
const request = (path, body, user = mocks.user) => {
  mocks.user = user;
  return new Request(`http://localhost/api/v1/organizations/${organizationId}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "ai-action-create-1" },
    body: JSON.stringify(body),
  });
};
const context = (path) => ({ params: Promise.resolve({ path: [organizationId, ...(Array.isArray(path) ? path : path.split("/"))] }) });

describe("corporate AI action proposal authorization and execution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "proposer-1", email: "employee@example.test" };
    mocks.role = "EMPLOYEE";
    mocks.requireApiUser.mockImplementation(async () => ({ user: mocks.user, clerkUserId: "clerk-ai-action" }));
    mocks.membership.mockImplementation(async () => ({
      role: mocks.role, organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    }));
    mocks.budgetFindFirst.mockResolvedValue(budget);
    mocks.departmentCount.mockResolvedValue(1);
    mocks.proposalUpsert.mockImplementation(async ({ create }) => ({ ...baseProposal, ...create }));
    mocks.transaction.mockImplementation(async (callback) => callback(tx));
    mocks.queryRaw.mockResolvedValue([]);
    mocks.proposalFindFirst.mockResolvedValue(baseProposal);
    mocks.proposalUpdateMany.mockResolvedValue({ count: 1 });
    mocks.budgetUpdateMany.mockResolvedValue({ count: 1 });
    mocks.allocationDeleteMany.mockResolvedValue({ count: 0 });
    mocks.allocationCreateMany.mockResolvedValue({ count: 1 });
    mocks.revisionCreate.mockResolvedValue({});
  });

  it("allows an employee to propose but does not execute or mutate the budget", async () => {
    const response = await POST(request("ai-actions", {
      actionType: "BUDGET_ALLOCATION_ADJUSTMENT",
      budgetPlanId: budgetId,
      expectedVersion: 3,
      allocations: [{ departmentId: "dept-1", allocatedMinor: 2000 }],
      reason: "Rebalance department budgets",
    }), context(["ai-actions"]));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ id: "proposal-1", status: "PENDING" });
    expect(mocks.proposalUpsert).toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.budgetUpdateMany).not.toHaveBeenCalled();
  });

  it("rejects a viewer attempting to create a proposal", async () => {
    mocks.role = "VIEWER";
    const response = await POST(request("ai-actions", {
      actionType: "BUDGET_ALLOCATION_ADJUSTMENT", budgetPlanId: budgetId,
      expectedVersion: 3, allocations: [{ departmentId: "dept-1", allocatedMinor: 2000 }],
      reason: "Rebalance",
    }), context(["ai-actions"]));
    expect(response.status).toBe(403);
    expect(mocks.proposalUpsert).not.toHaveBeenCalled();
  });

  it("prevents the proposer from approving their own action", async () => {
    mocks.role = "ADMIN";
    const response = await POST(request("ai-actions/proposal-1/approve", { reason: "Looks good" }), context(["ai-actions", "proposal-1", "approve"]));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "SELF_APPROVAL_NOT_ALLOWED" } });
    expect(mocks.budgetUpdateMany).not.toHaveBeenCalled();
  });

  it("executes an approved allocation change atomically and records a budget revision", async () => {
    mocks.user = { id: "finance-approver-1", email: "finance@example.test" };
    mocks.role = "FINANCE_MANAGER";
    mocks.proposalFindFirst
      .mockResolvedValueOnce(baseProposal)
      .mockResolvedValueOnce(baseProposal)
      .mockResolvedValueOnce({ ...baseProposal, status: "EXECUTED", decidedById: "finance-approver-1" });
    const response = await POST(request("ai-actions/proposal-1/approve", { reason: "Approved after review" }, mocks.user), context(["ai-actions", "proposal-1", "approve"]));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ status: "EXECUTED", decidedById: "finance-approver-1" });
    expect(mocks.budgetUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: budgetId, organizationId, version: 3, status: { in: ["DRAFT", "ACTIVE"] } },
    }));
    expect(mocks.allocationDeleteMany).toHaveBeenCalledWith({ where: { budgetPlanId: budgetId } });
    expect(mocks.revisionCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: "AI_APPROVED_ALLOCATION_ADJUSTMENT", actorId: "finance-approver-1" }),
    }));
  });

  it("returns a conflict when a decision contradicts an existing terminal outcome", async () => {
    mocks.user = { id: "finance-approver-1", email: "finance@example.test" };
    mocks.role = "FINANCE_MANAGER";
    mocks.proposalFindFirst.mockResolvedValue({ ...baseProposal, status: "REJECTED", decidedById: "another-finance-approver" });
    const response = await POST(
      request("ai-actions/proposal-1/approve", { reason: "Try to approve after rejection" }, mocks.user),
      context(["ai-actions", "proposal-1", "approve"]),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "PROPOSAL_ALREADY_TERMINAL" } });
    expect(mocks.budgetUpdateMany).not.toHaveBeenCalled();
  });

  it("denies viewers from deciding proposals before opening a transaction", async () => {
    mocks.role = "VIEWER";
    const response = await POST(request("ai-actions/proposal-1/approve", { reason: "Approve" }), context(["ai-actions", "proposal-1", "approve"]));
    expect(response.status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
