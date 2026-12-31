import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findOutbox: vi.fn(),
  claimOutbox: vi.fn(),
  updateOutbox: vi.fn(),
  findNotification: vi.fn(),
  deliver: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    corporateNotificationOutbox: {
      findMany: mocks.findOutbox,
      updateMany: mocks.claimOutbox,
    },
    corporateNotification: { findUnique: mocks.findNotification },
  },
}));
vi.mock("@/lib/corporate/notification-delivery", () => ({
  deliverCorporateNotification: mocks.deliver,
}));

import { dispatchPendingCorporateNotificationOutbox } from "@/lib/corporate/notification-outbox";

const item = { id: "outbox-1", notificationId: "notification-1" };

describe("corporate notification outbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findOutbox.mockResolvedValue([item]);
    mocks.claimOutbox.mockResolvedValue({ count: 1 });
    mocks.updateOutbox.mockResolvedValue({ count: 1 });
    mocks.findNotification.mockResolvedValue({ emailStatus: "SENT", emailAttempts: 1 });
    mocks.deliver.mockResolvedValue({ status: "SENT", attempt: 1 });
  });

  it("claims pending work and completes the outbox after successful delivery", async () => {
    const result = await dispatchPendingCorporateNotificationOutbox();

    expect(result).toMatchObject({ scanned: 1, sent: 1, failed: 0, dead: 0 });
    expect(mocks.claimOutbox).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: item.id, status: "PENDING" }),
      data: expect.objectContaining({ attempts: { increment: 1 } }),
    }));
    expect(mocks.deliver).toHaveBeenCalledWith(item.notificationId);
    expect(mocks.updateOutbox).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: item.id, status: "PENDING" },
      data: expect.objectContaining({ status: "COMPLETED" }),
    }));
  });

  it("does not deliver work claimed by another worker", async () => {
    mocks.claimOutbox.mockResolvedValue({ count: 0 });

    const result = await dispatchPendingCorporateNotificationOutbox();

    expect(result).toMatchObject({ scanned: 1, skipped: 1 });
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it("schedules a bounded retry after a provider failure", async () => {
    mocks.deliver.mockResolvedValue({ status: "FAILED", attempt: 2 });
    mocks.findNotification.mockResolvedValue({ emailStatus: "FAILED", emailAttempts: 2 });

    const result = await dispatchPendingCorporateNotificationOutbox();

    expect(result).toMatchObject({ failed: 1, dead: 0 });
    expect(mocks.updateOutbox).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: item.id, status: "PENDING" },
      data: expect.objectContaining({
        lastError: "Email delivery is pending; it will be retried.",
      }),
    }));
  });

  it("moves notifications to dead letter after the delivery attempt limit", async () => {
    mocks.deliver.mockResolvedValue({ status: "SKIPPED" });
    mocks.findNotification.mockResolvedValue({ emailStatus: "FAILED", emailAttempts: 5 });

    const result = await dispatchPendingCorporateNotificationOutbox();

    expect(result).toMatchObject({ dead: 1 });
    expect(mocks.updateOutbox).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: item.id, status: "PENDING" },
      data: expect.objectContaining({ status: "DEAD" }),
    }));
  });
});
