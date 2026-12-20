import { signedAmount } from "@/lib/money";
import { audit } from "./ledger";
import { nextRecurringDateAfter, isTransactionDue } from "./recurrence";

/**
 * Post one occurrence. A compare-and-set claim makes retries/concurrent workers
 * safe; all writes commit together. The next date is computed from the original
 * anchor so delayed jobs do not shift monthly/yearly schedules.
 */
export async function processRecurringTransaction(db, { transactionId, userId, now = new Date() }) {
  return db.$transaction(async (tx) => {
    const template = await tx.transaction.findFirst({
      where: { id: transactionId, userId, isRecurring: true, status: "COMPLETED" },
    });
    if (!template || !isTransactionDue(template, now)) return { status: "skipped" };

    const nextDate = nextRecurringDateAfter(template.date, template.recurringInterval, now);
    if (!nextDate) return { status: "skipped" };
    const claim = await tx.transaction.updateMany({
      where: { id: template.id, userId, version: template.version, nextRecurringDate: template.nextRecurringDate },
      data: { lastProcessed: now, nextRecurringDate: nextDate, version: { increment: 1 } },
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