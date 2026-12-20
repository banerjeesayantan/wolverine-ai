/**
 * Calculate a recurring date from its original anchor, not from the previous
 * clamped occurrence. This prevents Jan 30 -> Feb 28 -> Mar 28 drift and keeps
 * end-of-month schedules (Jan 31 -> Feb 28 -> Mar 31) stable.
 *
 * occurrence is 1-based. Local calendar setters preserve wall-clock time.
 */
export function calculateNextRecurringDate(date, interval, occurrence = 1) {
  const anchor = new Date(date);
  if (Number.isNaN(anchor.getTime()) || !Number.isInteger(occurrence) || occurrence < 1) return null;
  const next = new Date(anchor);
  switch (interval) {
    case "DAILY": next.setDate(anchor.getDate() + occurrence); break;
    case "WEEKLY": next.setDate(anchor.getDate() + 7 * occurrence); break;
    case "MONTHLY":
    case "YEARLY": {
      const anchorDay = anchor.getDate();
      const anchorIsMonthEnd = anchorDay === new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate();
      next.setDate(1);
      if (interval === "MONTHLY") next.setMonth(anchor.getMonth() + occurrence);
      else next.setFullYear(anchor.getFullYear() + occurrence, anchor.getMonth());
      const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
      next.setDate(anchorIsMonthEnd ? lastDay : Math.min(anchorDay, lastDay));
      break;
    }
    default: return null;
  }
  return next;
}

/** Return the first anchored occurrence strictly after the supplied date. */
export function nextRecurringDateAfter(anchor, interval, after) {
  const cutoff = new Date(after);
  if (Number.isNaN(cutoff.getTime())) return null;
  let occurrence = 1;
  let candidate = calculateNextRecurringDate(anchor, interval, occurrence);
  while (candidate && candidate <= cutoff) {
    occurrence += 1;
    if (occurrence > 100_000) throw new RangeError("Recurring schedule is too old to advance safely");
    candidate = calculateNextRecurringDate(anchor, interval, occurrence);
  }
  return candidate;
}

/** A recurring transaction is due only when its scheduled next date has arrived. */
export function isTransactionDue(transaction, now = new Date()) {
  if (!transaction.isRecurring || !transaction.nextRecurringDate) return false;
  return new Date(transaction.nextRecurringDate) <= now;
}