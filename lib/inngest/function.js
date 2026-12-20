import { inngest } from "./client";
import { db } from "@/lib/prisma";
import { processRecurringTransaction as postRecurring } from "@/services/transactions/recurring";

// Idempotent recurring transaction worker. The service claims the due schedule
// slot inside the same transaction that posts the ledger entry.
export const processRecurringTransaction = inngest.createFunction(
  {
    id: "process-recurring-transaction",
    name: "Process Recurring Transaction",
    throttle: { limit: 10, period: "1m", key: "event.data.userId" },
  },
  { event: "transaction.recurring.process" },
  async ({ event, step }) => {
    if (!event?.data?.transactionId || !event?.data?.userId) {
      return { error: "Missing required event data" };
    }
    return step.run("process-transaction", () =>
      postRecurring(db, { transactionId: event.data.transactionId, userId: event.data.userId })
    );
  }
);

export const triggerRecurringTransactions = inngest.createFunction(
  {
    id: "trigger-recurring-transactions",
    name: "Trigger Recurring Transactions",
  },
  { cron: "0 0 * * *" },
  async ({ step }) => {
    const recurringTransactions = await step.run("fetch-recurring-transactions", () =>
      db.transaction.findMany({
        where: {
          isRecurring: true,
          status: "COMPLETED",
          nextRecurringDate: { lte: new Date() },
        },
        select: { id: true, userId: true },
      })
    );

    if (recurringTransactions.length) {
      await inngest.send(recurringTransactions.map((transaction) => ({
        name: "transaction.recurring.process",
        data: { transactionId: transaction.id, userId: transaction.userId },
      })));
    }

    return { triggered: recurringTransactions.length };
  }
);
