import { signedAmount } from "@/lib/money";
import { audit } from "./ledger";
import { calculateNextRecurringDate, isTransactionDue } from "./recurrence";

/**
 * Post one occurrence of a recurring transaction. Idempotent and safe to retry:
 * the schedule is advanced with a compare-and-set (`updateMany` keyed on the
 * nextRecurringDate we read). If two workers race or Inngest retries, only one
 * claim succeeds; the other returns without posting. Claim, new transaction and
 * balance change commit together or not at all.
 */
export async function processRecurringTransaction(db, { transactionId, userId, now = new Date() }) {
  return db.$transaction(async (tx) => {
    const template = await tx.transaction.findFirst({
      where: { id: transactionId, userId, isRecurring: true, status: "COMPLETED" },
    });
    if (!template || !isTransactionDue(template, now)) return { status: "skipped" };

    const claim = await tx.transaction.updateMany({
      where: { id: template.id, userId, nextRecurringDate: template.nextRecurringDate },
      data: { lastProcessed: now, nextRecurringDate: calculateNextRecurringDate(now, template.recurringInterval) },
    });
    if (claim.count !== 1) return { status: "already-processed" };

    const created = await tx.transaction.create({
      data: {
        type: template.type,
        amount: template.amount,
        description: `${template.description ?? ""} (Recurring)`.trim(),
        date: now,
        category: template.category,
        userId: template.userId,
        accountId: template.accountId,
        isRecurring: false,
      },
    });
    await audit(tx, {
      userId, transactionId: created.id, action: "CREATE", actor: "system",
      after: { id: created.id, type: created.type, amount: String(template.amount), category: created.category, accountId: created.accountId, recurringSource: template.id },
    });
    await tx.account.update({
      where: { id: template.accountId },
      data: { balance: { increment: signedAmount(template.type, template.amount).toString() } },
    });
    return { status: "processed", transactionId: created.id };
  });
}
