import { db } from "@/lib/prisma";
import { deliverCorporateNotification } from "@/lib/corporate/notification-delivery";

const CLAIM_COOLDOWN_MS = 10 * 60 * 1000;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const MAX_DELIVERY_ATTEMPTS = 5;

export async function dispatchPendingCorporateNotificationOutbox({ limit = 50 } = {}) {
  const now = new Date();
  const items = await db.corporateNotificationOutbox.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now } },
    orderBy: [{ nextAttemptAt: "asc" }, { createdAt: "asc" }],
    take: Math.min(Math.max(limit, 1), 100),
    select: { id: true, notificationId: true },
  });

  const totals = { scanned: items.length, sent: 0, failed: 0, skipped: 0, dead: 0 };
  for (const item of items) {
    const claimedAt = new Date();
    const claim = await db.corporateNotificationOutbox.updateMany({
      where: { id: item.id, status: "PENDING", nextAttemptAt: { lte: claimedAt } },
      data: {
        attempts: { increment: 1 },
        nextAttemptAt: new Date(claimedAt.getTime() + CLAIM_COOLDOWN_MS),
      },
    });
    if (claim.count !== 1) {
      totals.skipped += 1;
      continue;
    }

    let delivery;
    try {
      delivery = await deliverCorporateNotification(item.notificationId);
    } catch {
      delivery = { status: "ERROR" };
    }

    const notification = await db.corporateNotification.findUnique({
      where: { id: item.notificationId },
      select: { emailStatus: true, emailAttempts: true },
    });
    if (!notification || notification.emailStatus === "SENT") {
      await db.corporateNotificationOutbox.updateMany({
        where: { id: item.id, status: "PENDING" },
        data: { status: notification ? "COMPLETED" : "DEAD", processedAt: new Date(), lastError: null },
      });
      if (notification) totals.sent += 1;
      else totals.dead += 1;
      continue;
    }

    if (notification.emailAttempts >= MAX_DELIVERY_ATTEMPTS) {
      await db.corporateNotificationOutbox.updateMany({
        where: { id: item.id, status: "PENDING" },
        data: {
          status: "DEAD",
          processedAt: new Date(),
          lastError: "Maximum email delivery attempts reached.",
        },
      });
      totals.dead += 1;
      continue;
    }

    const nextAttemptAt = new Date(Date.now() + (delivery.status === "SKIPPED" ? CLAIM_COOLDOWN_MS : RETRY_DELAY_MS));
    await db.corporateNotificationOutbox.updateMany({
      where: { id: item.id, status: "PENDING" },
      data: {
        nextAttemptAt,
        lastError: "Email delivery is pending; it will be retried.",
      },
    });
    if (delivery.status === "FAILED" || delivery.status === "ERROR") totals.failed += 1;
    else totals.skipped += 1;
  }
  return totals;
}
