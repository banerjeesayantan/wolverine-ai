import { z } from "zod";
import { D, toDecimal, parseMoneyInput } from "@/lib/money";
import { defineTool } from "./runtime";
import { monthlySummary, cashFlowSeries, budgetStatus, detectAnomalies, forecastCashFlow, monthRange } from "@/services/analytics/engine";
import { buildEvidence, generateInsight } from "@/services/ai/insights";
import { valuePortfolio } from "@/services/fx/convert";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month must look like 2026-12");

// `repo` contract (all methods are scoped by userId inside the implementation):
//   getTransactions(userId, {from, to}), getBudget(userId), getAccounts(userId), getRates(userId),
//   saveAlert(userId, alert) -> {created}, saveInsight(userId, insight) -> {id}, updateBudget(userId, amount),
//   getUserEmail(userId)

const monthBounds = (m, back = 0) => {
  const [y, mo] = m.split("-").map(Number);
  return { from: new Date(Date.UTC(y, mo - 1 - back, 1)), to: new Date(Date.UTC(y, mo, 1)) }; // [from, to)
};

async function txsFor(ctx, m, back = 0) {
  const { from } = monthBounds(m, back);
  const { to } = monthBounds(m, 0);
  return ctx.repo.getTransactions(ctx.userId, { from, to });
}

export const tools = [
  defineTool({
    name: "get_month_summary", description: "Income, expenses, net and category breakdown for a month.",
    inputSchema: z.object({ month }),
    run: async (ctx, { month: m }) => monthlySummary(await txsFor(ctx, m), m),
  }),
  defineTool({
    name: "get_cash_flow", description: "Monthly income/expense/net for the last N months.",
    inputSchema: z.object({ endMonth: month, months: z.number().int().min(1).max(24).default(6) }),
    run: async (ctx, { endMonth, months }) => cashFlowSeries(await txsFor(ctx, endMonth, months - 1), endMonth, months),
  }),
  defineTool({
    name: "detect_anomalies", description: "Unusually large expenses compared with category history.",
    inputSchema: z.object({ month, lookbackMonths: z.number().int().min(3).max(24).default(12) }),
    run: async (ctx, { month: m, lookbackMonths }) => {
      const txs = await txsFor(ctx, m, lookbackMonths - 1);
      return detectAnomalies(txs).filter((a) => a.date && new Date(a.date).toISOString().slice(0, 7) === m);
    },
  }),
  defineTool({
    name: "get_budget_status", description: "Budget usage for a month (all of the user's accounts).",
    inputSchema: z.object({ month }),
    run: async (ctx, { month: m }) => {
      const budget = await ctx.repo.getBudget(ctx.userId);
      if (!budget) return { hasBudget: false };
      const s = monthlySummary(await txsFor(ctx, m), m);
      return { hasBudget: true, month: m, ...budgetStatus(budget.amount, s.expense) };
    },
  }),
  defineTool({
    name: "forecast_cash_flow", description: "Explainable cash-flow projection.",
    inputSchema: z.object({ endMonth: month, horizon: z.number().int().min(1).max(6).default(3) }),
    run: async (ctx, { endMonth, horizon }) => forecastCashFlow(cashFlowSeries(await txsFor(ctx, endMonth, 11), endMonth, 12), horizon),
  }),
  defineTool({
    name: "generate_insight", description: "Build verified evidence for a month, have the model explain it, and store the result.",
    inputSchema: z.object({ month }),
    run: async (ctx, { month: m }) => {
      const all = await txsFor(ctx, m, 11);
      const summary = monthlySummary(all, m);
      const series = cashFlowSeries(all, m, 6);
      const budget = await ctx.repo.getBudget(ctx.userId);
      const accounts = await ctx.repo.getAccounts(ctx.userId);
      const user = await ctx.repo.getUserSettings?.(ctx.userId);
      let portfolio = null;
      if (accounts?.length && accounts.some((a) => a.currency && a.currency !== (user?.baseCurrency ?? "USD"))) {
        portfolio = valuePortfolio(accounts, user?.baseCurrency ?? "USD", await ctx.repo.getRates(ctx.userId), ctx.now());
      }
      const evidence = buildEvidence({
        month: m, summary, cashFlow: series,
        anomalies: detectAnomalies(all).filter((a) => new Date(a.date).toISOString().slice(0, 7) === m),
        budget: budget ? budgetStatus(budget.amount, summary.expense) : null,
        forecast: forecastCashFlow(series, 1), portfolio,
      });
      const result = await generateInsight({ evidence, model: ctx.model });
      const saved = await ctx.repo.saveInsight(ctx.userId, { kind: "briefing", period: m, evidence, narrative: result.narrative, model: result.source === "ai" ? result.model : null });
      return { insightId: saved.id, source: result.source, fallbackReason: result.fallbackReason ?? null, usage: result.usage };
    },
  }),
  defineTool({
    name: "create_risk_alert", description: "Record a risk alert. Idempotent per dedupeKey. Informational: changes no financial data.",
    inputSchema: z.object({
      type: z.enum(["BUDGET_OVERRUN", "BUDGET_WARNING", "ANOMALY", "LOW_BALANCE"]),
      severity: z.enum(["INFO", "WARNING", "CRITICAL"]),
      title: z.string().trim().min(1).max(200), detail: z.string().trim().min(1).max(1000),
      evidence: z.record(z.any()).default({}), dedupeKey: z.string().trim().min(1).max(200),
    }),
    run: async (ctx, alert) => ctx.repo.saveAlert(ctx.userId, alert),
  }),
  // ---- consequential tools: only ever executed after explicit user approval ----
  defineTool({
    name: "update_budget", description: "Change the user's monthly budget.", consequential: true,
    inputSchema: z.object({ amount: z.union([z.string(), z.number()]).transform((v, ctx) => { try { return parseMoneyInput(v).toFixed(2); } catch (e) { ctx.addIssue({ code: "custom", message: e.message }); return z.NEVER; } }) }),
    run: async (ctx, { amount }) => { await ctx.repo.updateBudget(ctx.userId, amount); return { budget: amount }; },
  }),
  defineTool({
    name: "send_report_email", description: "Email the monthly report to the user's own address.", consequential: true,
    inputSchema: z.object({ month }), // no recipient field: it can only ever go to the account owner
    run: async (ctx, { month: m }) => {
      const to = await ctx.repo.getUserEmail(ctx.userId);
      if (!to || !ctx.email) throw new Error("Email is not configured");
      const s = monthlySummary(await txsFor(ctx, m), m);
      const res = await ctx.email.send({ to, subject: `Your ${m} financial report`, text: `Income ${s.income}\nExpenses ${s.expense}\nNet ${s.net}` });
      if (res?.success === false) throw new Error("Email failed to send");
      return { sentTo: "account email", month: m };
    },
  }),
];

export const currentMonth = (now) => `${now().getUTCFullYear()}-${String(now().getUTCMonth() + 1).padStart(2, "0")}`;
export const previousMonth = (now) => monthRange(currentMonth(now), 2)[0];
