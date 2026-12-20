"use server";

import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { createPrismaRepo } from "@/services/agents/prisma-repo";
import { monthlySummary, cashFlowSeries, budgetStatus, detectAnomalies, forecastCashFlow, monthKey } from "@/services/analytics/engine";
import { valuePortfolio } from "@/services/fx/convert";

/** Everything on the Command Center comes from the deterministic engine over the user's own records. */
export async function getCommandCenterData() {
  const { user } = await requireUser();
  const repo = createPrismaRepo(db);
  const now = new Date();
  const month = monthKey(now);
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

  const [txs, budget, accounts, rates, insight, openAlerts, recent] = await Promise.all([
    repo.getTransactions(user.id, { from, to }),
    repo.getBudget(user.id),
    repo.getAccounts(user.id),
    repo.getRates(user.id),
    db.financialInsight.findFirst({ where: { userId: user.id, kind: "briefing" }, orderBy: { createdAt: "desc" } }),
    db.riskAlert.findMany({ where: { userId: user.id, status: "OPEN" }, orderBy: { createdAt: "desc" }, take: 5 }),
    db.transaction.findMany({ where: { userId: user.id }, orderBy: { date: "desc" }, take: 8, include: { account: { select: { name: true, currency: true } } } }),
  ]);

  const summary = monthlySummary(txs, month);
  const series = cashFlowSeries(txs, month, 6);
  const portfolio = valuePortfolio(accounts, user.baseCurrency, rates, now);
  const liabilities = accounts.filter((a) => Number(a.balance) < 0);
  return {
    month, baseCurrency: user.baseCurrency,
    fxMissingCount: txs.filter((t) => t.fxMissing).length,
    summary, series,
    budget: budget ? budgetStatus(budget.amount, summary.expense) : null,
    anomalies: detectAnomalies(txs).filter((a) => monthKey(a.date) === month).slice(0, 5).map((a) => ({ ...a, date: a.date.toISOString() })),
    forecast: forecastCashFlow(cashFlowSeries(txs, month, 12), 3),
    portfolio: { ...portfolio, lines: portfolio.lines.map((l) => ({ ...l, rateAt: l.rateAt.toISOString() })) },
    liabilityCount: liabilities.length,
    insight: insight ? { id: insight.id, period: insight.period, narrative: insight.narrative, model: insight.model, createdAt: insight.createdAt.toISOString() } : null,
    openAlerts: openAlerts.map((a) => ({ id: a.id, title: a.title, detail: a.detail, severity: a.severity, createdAt: a.createdAt.toISOString() })),
    recent: recent.map((t) => ({ id: t.id, type: t.type, amount: t.amount.toString(), category: t.category, description: t.description, date: t.date.toISOString(), account: t.account.name, currency: t.account.currency })),
  };
}

export async function listInsights(limit = 10) {
  const { user } = await requireUser();
  const take = Math.min(Math.max(Number.isInteger(limit) ? limit : 10, 1), 50);
  const rows = await db.financialInsight.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take });
  return rows.map((r) => ({ id: r.id, kind: r.kind, period: r.period, narrative: r.narrative, model: r.model, createdAt: r.createdAt.toISOString() }));
}
