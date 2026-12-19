import { inngest } from "./client";
import { db } from "@/lib/prisma";
import { getAgentRuntime } from "@/lib/agents-runtime";
import { fetchRates } from "@/services/fx/provider";

// Weekday FX reference-rate refresh for every currency pair users actually hold.
export const refreshExchangeRates = inngest.createFunction(
  { id: "refresh-exchange-rates", name: "Refresh exchange rates" },
  { cron: "0 17 * * 1-5" },
  async ({ step }) => {
    const pairs = await step.run("collect-currencies", async () => {
      const users = await db.user.findMany({ select: { baseCurrency: true, accounts: { select: { currency: true } } } });
      const byBase = new Map();
      for (const u of users) {
        const set = byBase.get(u.baseCurrency) ?? new Set();
        u.accounts.forEach((a) => a.currency !== u.baseCurrency && set.add(a.currency));
        if (set.size) byBase.set(u.baseCurrency, set);
      }
      return [...byBase.entries()].map(([base, set]) => ({ base, symbols: [...set] }));
    });
    let stored = 0;
    for (const { base, symbols } of pairs) {
      stored += await step.run(`fetch-${base}`, async () => {
        const rows = await fetchRates(base, symbols);
        return (await db.exchangeRate.createMany({ data: rows, skipDuplicates: true })).count; // idempotent
      });
    }
    return { stored };
  }
);

// Daily budget watch: raises alerts / approval requests, never changes a budget by itself.
export const dailyBudgetMonitor = inngest.createFunction(
  { id: "daily-budget-monitor", name: "Daily budget monitor agent" },
  { cron: "0 8 * * *" },
  async ({ step }) => {
    const userIds = await step.run("users-with-budgets", async () => (await db.budget.findMany({ select: { userId: true } })).map((b) => b.userId));
    const results = [];
    for (const userId of userIds) {
      results.push(await step.run(`monitor-${userId}`, async () => {
        const r = await getAgentRuntime().runAgent(userId, "budget_monitor", {});
        return { userId, status: r.status };
      }));
    }
    return { processed: results.length };
  }
);
