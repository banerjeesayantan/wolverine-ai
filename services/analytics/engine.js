import { D, toDecimal } from "@/lib/money";

// Deterministic financial engine. All money is summed as Decimal and returned as fixed 2dp strings.
// Months are bucketed in UTC so results do not depend on the server's timezone.

export const monthKey = (date) => {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const inMonth = (t, key) => monthKey(t.date) === key;
const completed = (txs) => txs.filter((t) => (!t.status || t.status === "COMPLETED") && !t.fxMissing);

export function monthlySummary(transactions, month) {
  let income = new D(0), expense = new D(0);
  const cats = new Map();
  for (const t of completed(transactions).filter((t) => inMonth(t, month))) {
    const amt = toDecimal(t.amount);
    if (t.type === "INCOME") income = income.plus(amt);
    else {
      expense = expense.plus(amt);
      cats.set(t.category, (cats.get(t.category) ?? new D(0)).plus(amt));
    }
  }
  const net = income.minus(expense);
  const byCategory = [...cats.entries()]
    .map(([category, total]) => ({ category, total: total.toFixed(2), percent: expense.isZero() ? 0 : total.div(expense).times(100).toDecimalPlaces(2).toNumber() }))
    .sort((a, b) => new D(b.total).comparedTo(new D(a.total)) || a.category.localeCompare(b.category));
  return {
    month,
    income: income.toFixed(2),
    expense: expense.toFixed(2),
    net: net.toFixed(2),
    savingsRate: income.isZero() ? null : net.div(income).times(100).toDecimalPlaces(2).toNumber(),
    byCategory,
  };
}

export function monthRange(endMonth, count) {
  const [y, m] = endMonth.split("-").map(Number);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(monthKey(d));
  }
  return out;
}

export function cashFlowSeries(transactions, endMonth, count = 6) {
  return monthRange(endMonth, count).map((month) => {
    const s = monthlySummary(transactions, month);
    return { month, income: s.income, expense: s.expense, net: s.net };
  });
}

export function budgetStatus(budgetAmount, spent, warnAt = 80) {
  const budget = toDecimal(budgetAmount), used = toDecimal(spent);
  // Classify on the exact ratio; rounding for display must never push a budget over a threshold.
  const exact = budget.isZero() ? new D(0) : used.div(budget).times(100);
  const percentUsed = exact.toDecimalPlaces(2).toNumber();
  const status = exact.gte(100) ? "OVER" : exact.gte(warnAt) ? "WARNING" : "OK";
  return { budget: budget.toFixed(2), spent: used.toFixed(2), remaining: budget.minus(used).toFixed(2), percentUsed, status };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};

/**
 * Robust per-category outlier detection (median + MAD). A transaction is flagged only when
 * its category has enough history and it exceeds median + threshold * scaled-MAD. Statistics
 * use JS numbers (scores only); amounts reported back stay exact strings.
 */
export function detectAnomalies(transactions, { minSamples = 5, threshold = 3.5, minExcess = 0 } = {}) {
  const expenses = completed(transactions).filter((t) => t.type === "EXPENSE");
  const byCat = new Map();
  for (const t of expenses) byCat.set(t.category, [...(byCat.get(t.category) ?? []), t]);
  const out = [];
  for (const [category, txs] of byCat) {
    if (txs.length < minSamples) continue;
    const amounts = txs.map((t) => toDecimal(t.amount).toNumber());
    const med = median(amounts);
    const mad = median(amounts.map((a) => Math.abs(a - med)));
    const scale = mad === 0 ? Math.max(med * 0.1, 0.01) : mad * 1.4826; // avoid divide-by-zero on very regular spend
    for (const t of txs) {
      const a = toDecimal(t.amount).toNumber();
      const score = (a - med) / scale;
      if (score >= threshold && a - med >= minExcess) {
        out.push({
          transactionId: t.id, category, date: t.date, amount: toDecimal(t.amount).toFixed(2),
          typicalAmount: new D(med).toFixed(2), score: Math.round(score * 100) / 100,
          reason: `${category} expense is ${(a / (med || 1)).toFixed(1)}x the typical amount for this category`,
        });
      }
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * Explainable forecast: expected = mean of the last `window` observed months; range = min/max
 * of the last 6. Needs at least 3 months of history, otherwise it says so instead of guessing.
 */
export function forecastCashFlow(series, horizon = 3, { window = 3, minMonths = 3 } = {}) {
  const active = series.filter((s) => !(new D(s.income).isZero() && new D(s.expense).isZero()));
  if (active.length < minMonths) return { sufficientData: false, reason: `Need at least ${minMonths} months of activity`, months: [] };
  const recent = active.slice(-window), range = active.slice(-6);
  const mean = (key, xs) => xs.reduce((a, s) => a.plus(new D(s[key])), new D(0)).div(xs.length);
  const lastMonth = series[series.length - 1].month;
  const [y, m] = lastMonth.split("-").map(Number);
  const months = [];
  for (let i = 1; i <= horizon; i++) {
    const income = mean("income", recent), expense = mean("expense", recent);
    const nets = range.map((s) => new D(s.net));
    months.push({
      month: monthKey(new Date(Date.UTC(y, m - 1 + i, 1))),
      income: income.toFixed(2), expense: expense.toFixed(2), net: income.minus(expense).toFixed(2),
      netLow: D.min(...nets).toFixed(2), netHigh: D.max(...nets).toFixed(2),
    });
  }
  return { sufficientData: true, method: `mean of last ${recent.length} active months`, basedOnMonths: recent.map((s) => s.month), months };
}
