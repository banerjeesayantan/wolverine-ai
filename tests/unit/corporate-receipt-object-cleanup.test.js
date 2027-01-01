import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  updateMany: vi.fn(),
  deleteObject: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: { corporateReceiptObjectCleanup: { findMany: mocks.findMany, updateMany: mocks.updateMany } },
}));
vi.mock("@/lib/corporate/receipt-storage", () => ({ deleteReceiptObject: mocks.deleteObject }));

import { dispatchPendingCorporateReceiptObjectCleanups } from "@/lib/corporate/receipt-object-cleanup";

const organizationId = "org-cleanup";
const objectKey = `corporate/${organizationId}/expenses/expense-1/123e4567-e89b-12d3-a456-426614174000`;
const item = { id: "cleanup-1", organizationId, objectKey, attempts: 0 };

describe("corporate receipt object cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateMany.mockReset();
    mocks.findMany.mockResolvedValue([item]);
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.updateMany.mockResolvedValueOnce({ count: 0 }); // expired final-attempt lease sweep
    mocks.deleteObject.mockResolvedValue(undefined);
  });

  it("claims work with a fencing token and marks the object complete", async () => {
    const result = await dispatchPendingCorporateReceiptObjectCleanups();

    expect(result).toMatchObject({ scanned: 1, completed: 1, retried: 0, dead: 0 });
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: item.id }),
      data: expect.objectContaining({
        status: "PROCESSING",
        attempts: { increment: 1 },
        lockToken: expect.any(String),
      }),
    }));
    expect(mocks.deleteObject).toHaveBeenCalledWith(objectKey);
    expect(mocks.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: item.id, status: "PROCESSING", lockToken: expect.any(String) }),
      data: expect.objectContaining({ status: "COMPLETED", completedAt: expect.any(Date) }),
    }));
  });

  it("does not call R2 when another worker wins the conditional claim", async () => {
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });

    const result = await dispatchPendingCorporateReceiptObjectCleanups();

    expect(result).toMatchObject({ skipped: 1, completed: 0 });
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });

  it("schedules a retry with a sanitized error after provider failure", async () => {
    mocks.deleteObject.mockRejectedValue(new Error("secret bucket response and credentials"));

    const result = await dispatchPendingCorporateReceiptObjectCleanups();

    expect(result).toMatchObject({ retried: 1, dead: 0 });
    expect(mocks.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "PENDING",
        lastError: "Receipt object cleanup failed; a retry is scheduled.",
        lockedUntil: null,
        lockToken: null,
      }),
    }));
    expect(JSON.stringify(mocks.updateMany.mock.calls)).not.toContain("credentials");
  });

  it("moves exhausted work to dead letter without exposing provider errors", async () => {
    mocks.findMany.mockResolvedValue([{ ...item, attempts: 7 }]);
    mocks.deleteObject.mockRejectedValue(new Error("private provider detail"));

    const result = await dispatchPendingCorporateReceiptObjectCleanups();

    expect(result).toMatchObject({ dead: 1, retried: 0 });
    expect(mocks.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "DEAD",
        lastError: "Receipt object cleanup exhausted its retry limit.",
      }),
    }));
  });

  it("dead-letters an expired lease already at the retry ceiling without reclaiming it", async () => {
    mocks.findMany.mockResolvedValue([]); // exhausted leases are terminalized before the scan
    mocks.updateMany.mockReset();
    mocks.updateMany.mockResolvedValueOnce({ count: 1 }); // one expired lease was moved to DEAD

    const result = await dispatchPendingCorporateReceiptObjectCleanups();

    expect(result).toMatchObject({ scanned: 1, dead: 1, completed: 0 });
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: "PROCESSING",
        attempts: { gte: 8 },
      }),
      data: expect.objectContaining({ status: "DEAD", lockToken: null }),
    }));
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });

  it("refuses an object key that does not belong to the claimed organization", async () => {
    mocks.findMany.mockResolvedValue([{ ...item, objectKey: "corporate/other/expenses/e/123e4567-e89b-12d3-a456-426614174000" }]);

    const result = await dispatchPendingCorporateReceiptObjectCleanups();

    expect(result).toMatchObject({ retried: 1 });
    expect(mocks.deleteObject).not.toHaveBeenCalled();
  });
});
