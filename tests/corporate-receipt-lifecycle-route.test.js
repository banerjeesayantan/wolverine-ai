import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  membership: vi.fn(),
  expenseFindFirst: vi.fn(),
  receiptDeleteMany: vi.fn(),
  receiptEventCreate: vi.fn(),
  cleanupEnqueue: vi.fn(),
  transaction: vi.fn(),
  requireApiUser: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    organizationMember: { findFirst: mocks.membership },
    expense: { findFirst: mocks.expenseFindFirst },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/auth/require-api-user", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/security/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/email/send-email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/corporate/receipt-object-cleanup", () => ({ enqueueCorporateReceiptObjectCleanup: mocks.cleanupEnqueue }));

import { POST } from "@/app/api/v1/organizations/[[...path]]/route";

const organizationId = "org-receipt-lifecycle";
const expenseId = "expense-receipt-lifecycle";
const actor = { id: "finance-owner", email: "owner@example.test" };
const receipt = {
  id: "receipt-1",
  fileName: "invoice.png",
  contentType: "image/png",
  sizeBytes: 128,
  sha256: "a".repeat(64),
  storageProvider: "database",
  objectKey: null,
};

function makeRequest() {
  return new Request(
    `http://localhost/api/v1/organizations/${organizationId}/expenses/${expenseId}/receipt-delete`,
    { method: "POST" },
  );
}

const context = {
  params: Promise.resolve({ path: [organizationId, "expenses", expenseId, "receipt-delete"] }),
};

describe("corporate receipt lifecycle route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user: actor, clerkUserId: "clerk-owner" });
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.membership.mockResolvedValue({
      role: "OWNER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });
    mocks.expenseFindFirst.mockResolvedValue({
      id: expenseId, employeeId: "expense-submitter", receipt,
    });
    mocks.receiptDeleteMany.mockResolvedValue({ count: 1 });
    mocks.receiptEventCreate.mockResolvedValue({ id: "receipt-event-1" });
    mocks.cleanupEnqueue.mockResolvedValue({ count: 1 });
    mocks.transaction.mockImplementation(async (callback) => callback({
      corporateExpenseReceipt: { deleteMany: mocks.receiptDeleteMany },
      corporateExpenseReceiptEvent: { create: mocks.receiptEventCreate },
    }));
  });

  it("deletes receipt metadata and records an immutable lifecycle event in one transaction", async () => {
    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { id: receipt.id, state: "deleted", storageCleanup: "not_required" },
    });
    expect(mocks.receiptDeleteMany).toHaveBeenCalledWith({
      where: { id: receipt.id, expenseId, organizationId },
    });
    expect(mocks.receiptEventCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId, expenseId, actorId: actor.id, action: "DELETED",
        fileName: receipt.fileName, sha256: receipt.sha256,
        storageProvider: "database", objectKey: null,
      }),
    });
  });

  it("enqueues R2 object deletion in the same transaction as the immutable deleted event", async () => {
    const objectKey = `corporate/${organizationId}/expenses/${expenseId}/123e4567-e89b-12d3-a456-426614174000`;
    mocks.expenseFindFirst.mockResolvedValue({
      id: expenseId, employeeId: "expense-submitter",
      receipt: { ...receipt, storageProvider: "r2", objectKey },
    });

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { state: "deleted", storageCleanup: "pending" },
    });
    expect(mocks.cleanupEnqueue).toHaveBeenCalledWith(expect.anything(), {
      organizationId, objectKey,
    });
  });

  it("rejects a concurrent receipt removal without writing a second event", async () => {
    mocks.receiptDeleteMany.mockResolvedValue({ count: 0 });

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "RECEIPT_CHANGED_CONCURRENTLY" },
    });
    expect(mocks.receiptEventCreate).not.toHaveBeenCalled();
  });

  it("does not allow an unrelated viewer to remove another member's receipt", async () => {
    mocks.membership.mockResolvedValue({
      role: "VIEWER",
      organization: { id: organizationId, currency: "USD", timezone: "UTC" },
    });

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("returns not found when no receipt is attached", async () => {
    mocks.expenseFindFirst.mockResolvedValue({
      id: expenseId, employeeId: actor.id, receipt: null,
    });

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: "RECEIPT_NOT_FOUND" },
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
