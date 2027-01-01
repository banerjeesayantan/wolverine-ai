import { db } from "@/lib/prisma";
import { sendEmail } from "@/lib/email/send-email";

const MAX_DELIVERY_ATTEMPTS = 5;
const IN_FLIGHT_COOLDOWN_MS = 10 * 60 * 1000;

export async function deliverCorporateNotification(notificationId) {
  const prepared = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${notificationId}))`;
    const notification = await tx.corporateNotification.findUnique({
      where: { id: notificationId },
      include: { recipient: { select: { email: true } } },
    });
    if (!notification || notification.emailStatus === "SENT") return null;
    if (!["PENDING", "FAILED"].includes(notification.emailStatus)) return null;
    if (notification.emailAttempts >= MAX_DELIVERY_ATTEMPTS) return null;
    if (
      notification.emailStatus === "PENDING" &&
      notification.emailAttempts > 0 &&
      Date.now() - notification.updatedAt.getTime() < IN_FLIGHT_COOLDOWN_MS
    ) return null;

    const attempt = notification.emailAttempts + 1;
    await tx.corporateNotification.update({
      where: { id: notificationId },
      data: { emailAttempts: attempt, emailStatus: "PENDING", lastEmailError: null },
    });
    const delivery = await tx.corporateNotificationDelivery.create({
      data: { notificationId, attempt, status: "PENDING" },
    });
    return { notification, attempt, deliveryId: delivery.id };
  });

  if (!prepared) return { status: "SKIPPED" };

  let result;
  try {
    result = await sendEmail({
      to: prepared.notification.recipient.email,
      subject: prepared.notification.title,
      text: prepared.notification.body,
    });
  } catch {
    result = { success: false };
  }

  const sentAt = result?.success ? new Date() : null;
  const status = result?.success ? "SENT" : "FAILED";
  const safeError = result?.success
    ? null
    : "Email delivery failed. Check provider configuration and retry.";

  await db.$transaction([
    db.corporateNotificationDelivery.update({
      where: { id: prepared.deliveryId },
      data: { status, providerId: result?.data?.id || null, error: safeError },
    }),
    db.corporateNotification.updateMany({
      // Fence late provider responses: an older attempt must not overwrite a newer retry.
      where: { id: notificationId, emailAttempts: prepared.attempt, emailStatus: "PENDING" },
      data: { emailStatus: status, emailSentAt: sentAt, lastEmailError: safeError },
    }),
  ]);

  return { status, attempt: prepared.attempt };
}
