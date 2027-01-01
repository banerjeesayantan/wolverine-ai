import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  queryRaw: vi.fn(),
  findUnique: vi.fn(),
  notificationUpdate: vi.fn(),
  notificationUpdateMany: vi.fn(),
  deliveryCreate: vi.fn(),
  deliveryUpdate: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  db: {
    $transaction: mocks.transaction,
    corporateNotification: { update: mocks.notificationUpdate, updateMany: mocks.notificationUpdateMany },
    corporateNotificationDelivery: { update: mocks.deliveryUpdate },
  },
}));
vi.mock("@/lib/email/send-email", () => ({
  sendEmail: mocks.sendEmail,
}));

import { deliverCorporateNotification } from "@/lib/corporate/notification-delivery";

const notification = {
  id: "notification-1",
  title: "Expense assigned",
  body: "An expense needs your review.",
  emailStatus: "PENDING",
  emailAttempts: 0,
  updatedAt: new Date(Date.now() - 20 * 60 * 1000),
  recipient: { email: "reviewer@example.test" },
};

describe("corporate notification delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.transaction.mockImplementation(async (operation) => {
      if (typeof operation === "function") {
        return operation({
          $queryRaw: mocks.queryRaw,
          corporateNotification: {
            findUnique: mocks.findUnique,
            update: mocks.notificationUpdate,
          },
          corporateNotificationDelivery: { create: mocks.deliveryCreate },
        });
      }
      return Promise.all(operation);
    });
    mocks.findUnique.mockResolvedValue(notification);
    mocks.notificationUpdate.mockResolvedValue({});
    mocks.notificationUpdateMany.mockResolvedValue({ count: 1 });
    mocks.deliveryCreate.mockResolvedValue({ id: "delivery-1" });
    mocks.deliveryUpdate.mockResolvedValue({});
  });

  it("sends email and persists provider metadata and successful delivery state", async () => {
    mocks.sendEmail.mockResolvedValue({ success: true, data: { id: "resend-message-1" } });

    const result = await deliverCorporateNotification(notification.id);

    expect(result).toMatchObject({ status: "SENT", attempt: 1 });
    expect(mocks.queryRaw).toHaveBeenCalledOnce();
    expect(mocks.sendEmail).toHaveBeenCalledWith({
      to: "reviewer@example.test",
      subject: "Expense assigned",
      text: "An expense needs your review.",
    });
    expect(mocks.deliveryCreate).toHaveBeenCalledWith({
      data: { notificationId: notification.id, attempt: 1, status: "PENDING" },
    });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
  });

  it("persists a sanitized failure when the provider throws", async () => {
    mocks.sendEmail.mockRejectedValue(new Error("secret provider response with credentials"));

    const result = await deliverCorporateNotification(notification.id);

    expect(result).toMatchObject({ status: "FAILED", attempt: 1 });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
  });

  it("does not send an already delivered notification", async () => {
    mocks.findUnique.mockResolvedValue({ ...notification, emailStatus: "SENT" });

    const result = await deliverCorporateNotification(notification.id);

    expect(result).toEqual({ status: "SKIPPED" });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.deliveryCreate).not.toHaveBeenCalled();
  });

  it("stops retrying after the bounded attempt limit", async () => {
    mocks.findUnique.mockResolvedValue({ ...notification, emailAttempts: 5 });

    const result = await deliverCorporateNotification(notification.id);

    expect(result).toEqual({ status: "SKIPPED" });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.deliveryCreate).not.toHaveBeenCalled();
  });
});
