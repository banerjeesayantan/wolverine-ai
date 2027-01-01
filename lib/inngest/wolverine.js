import { inngest } from "./client";
import { db } from "@/lib/prisma";
import { getAgentRuntime } from "@/lib/agents-runtime";
import { fetchRates } from "@/services/fx/provider";
import { deliverCorporateNotification } from "@/lib/corporate/notification-delivery";
import { dispatchPendingCorporateNotificationOutbox } from "@/lib/corporate/notification-outbox";
import { dispatchPendingCorporateReceiptObjectCleanups } from "@/lib/corporate/receipt-object-cleanup";
import { enqueueDueCorporateReportJobs, dispatchCorporateReportJobs } from "@/lib/corporate/report-job-processor";

// Weekday FX reference-rate refresh for every currency pair users actually hold.
export const refreshExchangeRates = inngest.createFunction(
  { id: "refresh-exchange-rates", name: "Refresh exchange rates" },
  { cron: "0 17 * * 1-5" },
  async ({ step }) => {
    const pairs = await step.run("collect-currencies", async () => {
      const users = await db.user.findMany({ select: { baseCurrency: true, accounts: { select: { currency: true } } } });
      const byBase = new Map();
      for (const user of users) {
        const set = byBase.get(user.baseCurrency) ?? new Set();
        user.accounts.forEach((account) => account.currency !== user.baseCurrency && set.add(account.currency));
        if (set.size) byBase.set(user.baseCurrency, set);
      }
      return [...byBase.entries()].map(([base, set]) => ({ base, symbols: [...set] }));
    });
    let stored = 0;
    for (const { base, symbols } of pairs) {
      stored += await step.run(`fetch-${base}`, async () => {
        const rows = await fetchRates(base, symbols);
        return (await db.exchangeRate.createMany({ data: rows, skipDuplicates: true })).count;
      });
    }
    return { stored };
  }
);

// Daily budget monitoring is the single source of budget risk alerts and approval proposals.
export const dailyBudgetMonitor = inngest.createFunction(
  { id: "daily-budget-monitor", name: "Daily budget monitor agent" },
  { cron: "0 8 * * *" },
  async ({ step }) => {
    const userIds = await step.run("users-with-budgets", async () =>
      (await db.budget.findMany({ select: { userId: true } })).map((budget) => budget.userId)
    );
    const results = [];
    for (const userId of userIds) {
      results.push(await step.run(`monitor-${userId}`, async () => {
        const result = await getAgentRuntime().runAgent(userId, "budget_monitor", {});
        return { userId, status: result.status };
      }));
    }
    return { processed: results.length };
  }
);

// Monthly reports are prepared as approval requests. The email tool is only
// executed after the account owner explicitly approves the request in the app.
export const monthlyReportApprovals = inngest.createFunction(
  { id: "monthly-report-approval-requests", name: "Prepare monthly report approval requests" },
  { cron: "0 9 1 * *" },
  async ({ step }) => {
    const month = await step.run("previous-month", () => {
      const now = new Date();
      const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}`;
    });
    const userIds = await step.run("users-for-monthly-reports", async () =>
      (await db.user.findMany({ select: { id: true } })).map((user) => user.id)
    );
    const results = [];
    for (const userId of userIds) {
      results.push(await step.run(`prepare-report-${userId}`, async () => {
        const result = await getAgentRuntime().runAgent(userId, "financial_reporter", { month });
        return { userId, status: result.status };
      }));
    }
    return { month, processed: results.length };
  }
);


// Durable retry worker for corporate notification email. In-app notifications
// remain committed independently; delivery retries are bounded and idempotent.
export const retryCorporateNotificationDeliveries = inngest.createFunction(
  { id: "retry-corporate-notification-deliveries", name: "Retry corporate notification email delivery" },
  { cron: "*/5 * * * *" },
  async ({ step }) => {
    const notificationIds = await step.run("find-retryable-corporate-notifications", async () => {
      const cutoff = new Date(Date.now() - 10 * 60 * 1000);
      const notifications = await db.corporateNotification.findMany({
        where: {
          emailStatus: { in: ["PENDING", "FAILED"] },
          emailAttempts: { lt: 5 },
          updatedAt: { lt: cutoff },
        },
        orderBy: [{ updatedAt: "asc" }, { createdAt: "asc" }],
        take: 50,
        select: { id: true },
      });
      return notifications.map(({ id }) => id);
    });

    let sent = 0;
    let failed = 0;
    let skipped = 0;
    for (const notificationId of notificationIds) {
      const result = await step.run(`retry-corporate-notification-${notificationId}`, () =>
        deliverCorporateNotification(notificationId)
      );
      if (result.status === "SENT") sent += 1;
      else if (result.status === "FAILED") failed += 1;
      else skipped += 1;
    }
    return { scanned: notificationIds.length, sent, failed, skipped };
  }
);


// Dispatch durable email work recorded in the corporate notification outbox.
// Each row is claimed with a conditional update before the provider is called.
export const dispatchCorporateNotificationOutbox = inngest.createFunction(
  { id: "dispatch-corporate-notification-outbox", name: "Dispatch corporate notification outbox" },
  { cron: "*/2 * * * *" },
  async ({ step }) => step.run("dispatch-pending-outbox", () =>
    dispatchPendingCorporateNotificationOutbox({ limit: 50 })
  )
);


// Durable, tenant-bound cleanup of private receipt objects in R2.
// Database deletion and this queue entry are committed atomically.
export const dispatchCorporateReceiptObjectCleanups = inngest.createFunction(
  { id: "dispatch-corporate-receipt-object-cleanups", name: "Dispatch corporate receipt object cleanups" },
  { cron: "*/2 * * * *" },
  async ({ step }) => step.run("dispatch-pending-receipt-cleanups", () =>
    dispatchPendingCorporateReceiptObjectCleanups({ limit: 25 })
  )
);


// Bounded dispatcher: atomically advances each due schedule and records a durable job.
export const enqueueCorporateReportSchedules = inngest.createFunction(
  { id: "enqueue-corporate-report-schedules", name: "Enqueue due corporate report schedules" },
  { cron: "*/5 * * * *" },
  async ({ step }) => step.run("enqueue-due-report-schedules", () =>
    enqueueDueCorporateReportJobs(db, new Date())
  )
);

// Durable worker: conditional lease claims, fencing tokens, bounded retries and terminal state.
export const processCorporateReportJobs = inngest.createFunction(
  { id: "process-corporate-report-jobs", name: "Process corporate report jobs", concurrency: { limit: 2 } },
  { cron: "*/2 * * * *" },
  async ({ step }) => step.run("process-report-jobs", () =>
    dispatchCorporateReportJobs(db, { limit: 10 })
  )
);
