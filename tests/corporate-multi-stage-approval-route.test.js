import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMembership: vi.fn(),
  findStageMembers: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  findExpense: vi.fn(),
  findEvent: vi.fn(),
  findAssignment: vi.fn(),
  findStep: vi.fn(),
  updateStep: vi.fn(),
  updateExpense: vi.fn(),
  createEvent: vi.fn(),
  upsertNotification: vi.fn(),
  upsertOutbox: vi.fn(),
  transaction: vi.fn(),
  queryRaw: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.findMembership, findMany: mocks.findStageMembers },
    expense: { findFirst: mocks.findExpense },
    expenseEvent: { findUnique: mocks.findEvent },
    corporateApprovalAssignment: { findFirst: mocks.findAssignment },
    corporateExpenseApprovalStep: { findFirst: mocks.findStep },
    corporateNotification: { upsert: mocks.upsertNotification },
    corporateNotificationOutbox: { upsert: mocks.upsertOutbox },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));

import { POST } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-staged-review";
const expenseId = "expense-staged-review";
const user = { id: "approver-staged-review", email: "approver@example.test" };
const context = { params: Promise.resolve({ path: [organizationId, "approvals", expenseId, "decision"] }) };

describe("corporate multi-stage approval decisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user, clerkUserId: "clerk-staged-review" });
    mocks.findStageMembers.mockResolvedValue([{ userId: "finance-reviewer" }]);
    mocks.findMembership.mockResolvedValue({
      role: "APPROVER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.findEvent.mockResolvedValue(null);
    mocks.findAssignment.mockResolvedValue(null);
    mocks.findStep
      .mockResolvedValueOnce({ id: "step-1", sequence: 1, requiredRole: "APPROVER" })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "step-2", sequence: 2, requiredRole: "FINANCE_MANAGER" });
    mocks.updateStep.mockResolvedValue({ id: "step-1", status: "APPROVED" });
    mocks.updateExpense.mockResolvedValue({ count: 1 });
    mocks.createEvent.mockResolvedValue({
      id: "event-1", decision: "approve", reason: "Reviewed", createdAt: new Date(),
    });
    const expense = {
      id: expenseId,
      organizationId,
      employeeId: "employee-staged-review",
      departmentId: "dept-a",
      amountMinor: 12500n,
      currency: "USD",
      merchant: "Travel",
      category: "Travel",
      businessPurpose: "Client visit",
      expenseDate: new Date("2026-12-20T00:00:00.000Z"),
      createdAt: new Date(),
      updatedAt: new Date(),
      status: "in_review",
      version: 2,
      policyVersion: 0,
      policyFlags: [],
      department: { id: "dept-a", name: "Operations" },
      employee: { id: "employee-staged-review", name: "Expense submitter", email: "employee@example.test" },
      vendor: null,
      approvalAssignments: [],
      approvalSteps: [
        { sequence: 1, label: "Department review", requiredRole: "APPROVER", status: "APPROVED", decision: "approve" },
        { sequence: 2, label: "Finance review", requiredRole: "FINANCE_MANAGER", status: "PENDING", decision: null },
      ],
    };
    mocks.findExpense.mockResolvedValue(expense);
    mocks.upsertNotification.mockResolvedValue({ id: "notification-1", emailStatus: "PENDING" });
    mocks.upsertOutbox.mockResolvedValue({ id: "outbox-1" });
    mocks.transaction.mockImplementation(async (callback) => callback({
      expense: { findFirst: mocks.findExpense, updateMany: mocks.updateExpense },
      expenseEvent: { findUnique: mocks.findEvent, create: mocks.createEvent },
      corporateApprovalAssignment: { findFirst: mocks.findAssignment },
      corporateExpenseApprovalStep: { findFirst: mocks.findStep, update: mocks.updateStep },
      corporateNotification: { upsert: mocks.upsertNotification },
      corporateNotificationOutbox: { upsert: mocks.upsertOutbox },
      organizationMember: { findFirst: mocks.findMembership, findMany: mocks.findStageMembers },
      $queryRaw: mocks.queryRaw,
    }));
  });

  it("keeps the expense in review after the first stage and exposes the remaining stage", async () => {
    const response = await POST(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/approvals/${expenseId}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "stage-one-decision" },
        body: JSON.stringify({ decision: "approve", reason: "Reviewed", expectedVersion: 1 }),
      }),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.queryRaw).toHaveBeenCalledOnce();
    expect(mocks.updateStep).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "step-1" },
      data: expect.objectContaining({ status: "APPROVED", decidedById: user.id }),
    }));
    expect(mocks.updateExpense).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: expenseId, organizationId, version: 1 }),
      data: { status: "in_review", version: { increment: 1 } },
    }));
    expect(mocks.findStageMembers).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ organizationId, status: "ACTIVE", role: { in: ["FINANCE_MANAGER", "OWNER", "ADMIN"] } }),
      take: 100,
    }));
    expect(mocks.upsertNotification).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ recipientId: "finance-reviewer", type: "approval_stage_ready" }),
    }));
    expect(mocks.upsertOutbox).toHaveBeenCalledWith({
      where: { notificationId: "notification-1" },
      update: {},
      create: { notificationId: "notification-1" },
    });
    expect(await response.json()).toMatchObject({
      data: { status: "pending", approvalStages: [
        { sequence: 1, status: "APPROVED" },
        { sequence: 2, status: "PENDING" },
      ] },
    });
  });

  it("aborts the approval transaction when next-stage recipient discovery fails", async () => {
    mocks.findStageMembers.mockRejectedValueOnce(new Error("notification lookup unavailable"));

    const response = await POST(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/approvals/${expenseId}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "stage-notification-failure" },
        body: JSON.stringify({ decision: "approve", reason: "Reviewed", expectedVersion: 1 }),
      }),
      context,
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: "INTERNAL" },
    });
    expect(mocks.findStageMembers).toHaveBeenCalled();
  });

  it("prevents the expense submitter from reviewing their own expense", async () => {
    mocks.findExpense.mockResolvedValue({
      id: expenseId,
      organizationId,
      employeeId: user.id,
    });

    const response = await POST(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/approvals/${expenseId}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "self-review" },
        body: JSON.stringify({ decision: "approve", reason: "Reviewed", expectedVersion: 1 }),
      }),
      context,
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "SELF_REVIEW_NOT_ALLOWED" },
    });
    expect(mocks.findEvent).not.toHaveBeenCalled();
  });

  it("does not allow an approver to decide a finance-manager stage", async () => {
    mocks.findStep.mockReset().mockResolvedValue({
      id: "step-finance", sequence: 2, requiredRole: "FINANCE_MANAGER",
    });

    const response = await POST(
      new Request(`http://localhost/api/v1/organizations/${organizationId}/approvals/${expenseId}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": "wrong-role" },
        body: JSON.stringify({ decision: "approve", reason: "Reviewed", expectedVersion: 1 }),
      }),
      context,
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "APPROVAL_STAGE_ROLE_REQUIRED" },
    });
    expect(mocks.updateExpense).not.toHaveBeenCalled();
  });
});
