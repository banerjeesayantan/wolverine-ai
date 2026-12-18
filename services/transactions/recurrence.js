export function calculateNextRecurringDate(date, interval) {
  const next = new Date(date);
  switch (interval) {
    case "DAILY": next.setDate(next.getDate() + 1); break;
    case "WEEKLY": next.setDate(next.getDate() + 7); break;
    case "MONTHLY": next.setMonth(next.getMonth() + 1); break;
    case "YEARLY": next.setFullYear(next.getFullYear() + 1); break;
    default: return null;
  }
  return next;
}

/**
 * A recurring transaction is due only when its scheduled next date has arrived.
 * (The original treated "never processed" as due, which duplicated every new
 * recurring transaction on the first cron run.)
 */
export function isTransactionDue(transaction, now = new Date()) {
  if (!transaction.isRecurring || !transaction.nextRecurringDate) return false;
  return new Date(transaction.nextRecurringDate) <= now;
}
