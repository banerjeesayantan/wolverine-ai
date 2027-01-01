import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  expenses: vi.fn(),
  expenseEvents: vi.fn(),
  receiptEvents: vi.fn(),
  budgetRevisions: vi.fn(),
  projectBudgetRevisions: vi.fn(),
  vendorEvents: vi.fn(),
  integrationEvents: vi.fn(),
  settingsEvents: vi.fn(),
  assignments: vi.fn(),
  membershipEvents: vi.fn(),
  users: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    expense: { findMany: mocks.expenses },
    expenseEvent: { findMany: mocks.expenseEvents },
    corporateExpenseReceiptEvent: { findMany: mocks.receiptEvents },
    budgetRevision: { findMany: mocks.budgetRevisions },
    corporateProjectBudgetRevision: { findMany: mocks.projectBudgetRevisions },
    corporateVendorEvent: { findMany: mocks.vendorEvents },
    corporateIntegrationEvent: { findMany: mocks.integrationEvents },
    corporateOrganizationSettingsEvent: { findMany: mocks.settingsEvents },
    corporateApprovalAssignment: { findMany: mocks.assignments },
    corporateMembershipEvent: { findMany: mocks.membershipEvents },
    user: { findMany: mocks.users },
  },
}));

import { getCorporateActivityFeed } from "@/lib/corporate/activity-feed";

const organizationId = "org-audit-1";
const now = new Date("2026-12-31T10:00:00.000Z");

describe("corporate organization activity feed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of [
      mocks.expenses, mocks.expenseEvents, mocks.receiptEvents, mocks.budgetRevisions,
      mocks.projectBudgetRevisions, mocks.vendorEvents, mocks.integrationEvents,
      mocks.settingsEvents, mocks.assignments, mocks.membershipEvents,
    ]) fn.mockResolvedValue([]);
    mocks.users.mockResolvedValue([{ id: "actor-1", name: "Finance Admin" }]);
  });

  it("merges organization-scoped histories in stable newest-first order with an opaque cursor", async () => {
    mocks.expenses.mockResolvedValue([{
      id: "expense-1", merchant: "Travel", employeeId: "actor-1",
      amountMinor: 12000n, currency: "USD", category: "Travel", status: "pending", createdAt: now,
    }]);
    mocks.receiptEvents.mockResolvedValue([{
      id: "receipt-event-1", expenseId: "expense-1", createdAt: new Date("2026-12-31T09:30:00.000Z"),
      actorId: "actor-1", action: "UPLOADED", fileName: "receipt.png", contentType: "image/png",
      sizeBytes: 256, sha256: "a".repeat(64), storageProvider: "database",
      expense: { id: "expense-1", merchant: "Travel" },
    }]);
    mocks.budgetRevisions.mockResolvedValue([{
      id: "budget-event-1", createdAt: new Date("2026-12-30T10:00:00.000Z"),
      budgetPlanId: "budget-1", action: "CREATE", actorId: "actor-1", reason: "Annual plan",
      version: 1, snapshot: { totalMinor: "500000" }, budgetPlan: { id: "budget-1", name: "FY27" },
    }]);

    const result = await getCorporateActivityFeed({ organizationId, limit: 1 });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      id: "expense-1", resourceType: "expense", action: "SUBMITTED",
      actor: { id: "actor-1", name: "Finance Admin" },
      snapshot: { amountMinor: "12000", currency: "USD" },
    });
    expect(result.page.hasMore).toBe(true);
    expect(result.page.nextCursor).toBeTruthy();
    expect(mocks.expenses).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
      take: 2,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }));
    expect(mocks.receiptEvents).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
      take: 2,
    }));
    expect(mocks.budgetRevisions).toHaveBeenCalledWith(expect.objectContaining({
      where: { budgetPlan: { organizationId } },
    }));
    expect(mocks.projectBudgetRevisions).toHaveBeenCalledWith(expect.objectContaining({
      where: { budget: { organizationId } },
    }));
    expect(mocks.vendorEvents).toHaveBeenCalledWith(expect.objectContaining({
      where: { vendor: { organizationId } },
    }));
    expect(mocks.integrationEvents).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
    }));
    expect(mocks.settingsEvents).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
    }));
    expect(mocks.assignments).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
    }));
    expect(mocks.membershipEvents).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId }, take: 2,
    }));
  });

  it("applies a resource filter and a stable timestamp/id cursor", async () => {
    const cursor = Buffer.from(JSON.stringify({
      id: "expense-cursor",
      createdAt: "2026-12-30T10:00:00.000Z",
    })).toString("base64url");

    await getCorporateActivityFeed({ organizationId, limit: 20, cursor, resourceType: "expense" });

    expect(mocks.expenses).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        organizationId,
        OR: [
          { createdAt: { lt: new Date("2026-12-30T10:00:00.000Z") } },
          { createdAt: new Date("2026-12-30T10:00:00.000Z"), id: { lt: "expense-cursor" } },
        ],
      },
    }));
    expect(mocks.expenseEvents).toHaveBeenCalled();
    expect(mocks.receiptEvents).not.toHaveBeenCalled();
    expect(mocks.budgetRevisions).not.toHaveBeenCalled();
    expect(mocks.vendorEvents).not.toHaveBeenCalled();
  });

  it("projects receipt upload metadata without exposing object keys or bytes", async () => {
    mocks.receiptEvents.mockResolvedValue([{
      id: "receipt-event-1", expenseId: "expense-1", createdAt: now, actorId: "actor-1", action: "UPLOADED",
      fileName: "receipt.png", contentType: "image/png", sizeBytes: 256,
      sha256: "a".repeat(64), storageProvider: "r2", objectKey: "private/key",
      expense: { id: "expense-1", merchant: "Travel" },
    }]);

    const result = await getCorporateActivityFeed({ organizationId, resourceType: "receipt" });

    expect(result.items[0]).toMatchObject({
      id: "receipt-event-1", resourceType: "receipt", resourceId: "expense-1", resourceName: "Travel receipt",
      action: "UPLOADED", actor: { id: "actor-1", name: "Finance Admin" },
      snapshot: { fileName: "receipt.png", contentType: "image/png", sizeBytes: 256, storageProvider: "r2" },
    });
    expect(result.items[0].snapshot).not.toHaveProperty("objectKey");
    expect(result.items[0].snapshot).not.toHaveProperty("data");
    expect(mocks.receiptEvents).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId },
    }));
  });


  it("retains a deleted receipt in the activity feed without exposing its storage key", async () => {
    mocks.receiptEvents.mockResolvedValue([{
      id: "receipt-delete-event", expenseId: "expense-1", createdAt: now, actorId: "actor-1",
      action: "DELETED", fileName: "receipt.png", contentType: "image/png", sizeBytes: 256,
      sha256: "b".repeat(64), storageProvider: "r2", objectKey: "private/object/key",
      expense: { id: "expense-1", merchant: "Travel" },
    }]);

    const result = await getCorporateActivityFeed({ organizationId, resourceType: "receipt" });

    expect(result.items[0]).toMatchObject({
      id: "receipt-delete-event", resourceType: "receipt", resourceId: "expense-1",
      action: "DELETED", actor: { id: "actor-1", name: "Finance Admin" },
    });
    expect(JSON.stringify(result.items[0])).not.toContain("private/object/key");
  });

  it("includes immutable membership and invitation lifecycle events without exposing invitation secrets", async () => {
    mocks.membershipEvents.mockResolvedValue([{
      id: "membership-event-1", createdAt: now, action: "INVITED", actorId: "actor-1",
      targetUserId: null, invitationId: "invite-1", reason: null,
      snapshot: { role: "APPROVER", expiresAt: "2027-01-07T10:00:00.000Z" },
      tokenHash: "must-not-be-selected",
    }]);

    const result = await getCorporateActivityFeed({ organizationId, resourceType: "membership" });

    expect(result.items[0]).toMatchObject({
      id: "membership-event-1", resourceType: "membership", action: "INVITED",
      actor: { id: "actor-1", name: "Finance Admin" },
      snapshot: { role: "APPROVER", invitationId: "invite-1" },
    });
    expect(result.items[0].snapshot).not.toHaveProperty("tokenHash");
    expect(mocks.membershipEvents).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId }, select: expect.objectContaining({ snapshot: true }),
    }));
    expect(mocks.expenses).not.toHaveBeenCalled();
  });

  it("rejects malformed cursors, resource filters, and unsafe page sizes", async () => {
    await expect(getCorporateActivityFeed({ organizationId, cursor: "not-base64-json" })).rejects.toMatchObject({
      code: "INVALID_CURSOR", status: 400,
    });
    await expect(getCorporateActivityFeed({ organizationId, resourceType: "personal_transactions" })).rejects.toMatchObject({
      code: "INVALID_RESOURCE_TYPE", status: 400,
    });
    await expect(getCorporateActivityFeed({ organizationId, limit: 101 })).rejects.toMatchObject({
      code: "INVALID_PAGE_SIZE", status: 400,
    });
    expect(mocks.expenses).not.toHaveBeenCalled();
  });
});
