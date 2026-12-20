import { AppError, NotFoundError } from "@/lib/errors";
import { D, signedAmount, toDecimal } from "@/lib/money";
import { calculateNextRecurringDate } from "./recurrence";

// All functions take `db` (a Prisma client) so they are testable and always run
// their related writes inside ONE database transaction. Balances change only via
// atomic `increment`, never read-modify-write, so concurrent writes cannot lose updates.

const snap = (t) => ({
  id: t.id, type: t.type, amount: toDecimal(t.amount).toFixed(2), category: t.category,
  date: new Date(t.date).toISOString(), accountId: t.accountId, description: t.description ?? null,
  isRecurring: !!t.isRecurring,
});

// Audit rows are written inside the same DB transaction as the change they describe:
// a change can never exist without its history, and a failed audit rolls the change back.
export const audit = (tx, { userId, transactionId, action, before = null, after = null, actor = "user" }) =>
  tx.transactionAudit.create({ data: { userId, transactionId, action, before, after, actor } });

const increment = (amount) => ({ balance: { increment: amount.toString() } });

function recurrenceFields(input) {
  return input.isRecurring
    ? { isRecurring: true, recurringInterval: input.recurringInterval, nextRecurringDate: calculateNextRecurringDate(input.date, input.recurringInterval) }
    : { isRecurring: false, recurringInterval: null, nextRecurringDate: null };
}

/**
 * On edit, keep the existing schedule unless the date or interval actually changed.
 * Recomputing from the original date on every edit could land in the past and
 * trigger an unwanted extra posting on the next cron run.
 */
function scheduleForUpdate(original, input) {
  if (!input.isRecurring) return recurrenceFields(input);
  const unchanged =
    original.isRecurring &&
    original.nextRecurringDate &&
    original.recurringInterval === input.recurringInterval &&
    new Date(original.date).getTime() === input.date.getTime();
  return unchanged
    ? { isRecurring: true, recurringInterval: input.recurringInterval, nextRecurringDate: original.nextRecurringDate }
    : recurrenceFields(input);
}

function dataFrom(input) {
  return {
    type: input.type,
    amount: input.amount.toFixed(2),
    description: input.description,
    date: input.date,
    category: input.category,
    accountId: input.accountId,
    ...recurrenceFields(input),
  };
}

export async function createTransactionForUser(db, userId, input, { actor = "user" } = {}) {
  return db.$transaction(async (tx) => {
    const account = await tx.account.findFirst({ where: { id: input.accountId, userId } });
    if (!account) throw new NotFoundError("Account not found");
    const created = await tx.transaction.create({ data: { ...dataFrom(input), userId } });
    await audit(tx, { userId, transactionId: created.id, action: "CREATE", after: snap(created), actor });
    await tx.account.update({ where: { id: account.id }, data: increment(signedAmount(input.type, input.amount)) });
    return created;
  });
}

export async function updateTransactionForUser(db, userId, transactionId, input, { actor = "user" } = {}) {
  return db.$transaction(async (tx) => {
    const original = await tx.transaction.findFirst({ where: { id: transactionId, userId } });
    if (!original) throw new NotFoundError("Transaction not found");

    // Destination account must belong to the same user (prevents moving funds onto someone else's account).
    const target = await tx.account.findFirst({ where: { id: input.accountId, userId } });
    if (!target) throw new NotFoundError("Account not found");

    const oldEffect = signedAmount(original.type, original.amount);
    const newEffect = signedAmount(input.type, input.amount);

    const claimed = await tx.transaction.updateMany({
      where: { id: transactionId, userId, version: original.version },
      data: {
        ...dataFrom(input),
        ...scheduleForUpdate(original, input),
        version: { increment: 1 },
      },
    });
    if (claimed.count !== 1) {
      throw new AppError("This transaction changed while you were editing it. Refresh and try again.", "CONCURRENT_MODIFICATION", 409);
    }
    const updated = await tx.transaction.findFirst({ where: { id: transactionId, userId } });
    if (!updated) throw new NotFoundError("Transaction not found");
    await audit(tx, { userId, transactionId, action: "UPDATE", before: snap(original), after: snap(updated), actor });

    if (original.accountId === input.accountId) {
      const delta = newEffect.minus(oldEffect);
      if (!delta.isZero()) await tx.account.update({ where: { id: input.accountId }, data: increment(delta) });
    } else {
      // Moved between accounts: reverse on the old one, apply on the new one.
      await tx.account.update({ where: { id: original.accountId }, data: increment(oldEffect.neg()) });
      await tx.account.update({ where: { id: input.accountId }, data: increment(newEffect) });
    }
    return updated;
  });
}

export async function deleteTransactionsForUser(db, userId, ids, { actor = "user" } = {}) {
  const uniqueIds = [...new Set(ids)];
  return db.$transaction(async (tx) => {
    const owned = await tx.transaction.findMany({ where: { id: { in: uniqueIds }, userId } });
    if (owned.length === 0) return { deleted: 0 };

    const changeByAccount = new Map();
    for (const t of owned) {
      const prev = changeByAccount.get(t.accountId) ?? new D(0);
      changeByAccount.set(t.accountId, prev.minus(signedAmount(t.type, t.amount))); // deleting reverses the effect
    }
    const deleted = await tx.transaction.deleteMany({ where: { id: { in: owned.map((t) => t.id) }, userId } });
    if (deleted.count !== owned.length) {
      throw new AppError("One or more transactions changed while you were deleting them. Refresh and try again.", "CONCURRENT_MODIFICATION", 409);
    }
    for (const t of owned) await audit(tx, { userId, transactionId: t.id, action: "DELETE", before: snap(t), actor });
    for (const [accountId, change] of changeByAccount) {
      if (!change.isZero()) await tx.account.update({ where: { id: accountId }, data: increment(change) });
    }
    return { deleted: owned.length };
  });
}
