const MIN_COMPARABLE_EXPENSES = 2;
const CHANGE_THRESHOLD_TENTHS = 200; // 20.0%

function aggregateApproved(rows) {
  const result = new Map();
  for (const row of rows || []) {
    if (row.status !== "approved") continue;
    const key = String(row.category || "Uncategorized").trim() || "Uncategorized";
    const current = result.get(key) || { amountMinor: 0n, expenseCount: 0 };
    current.amountMinor += BigInt(row._sum?.amountMinor ?? 0n);
    current.expenseCount += Number(row._count?._all ?? row._count?.id ?? 0);
    result.set(key, current);
  }
  return result;
}

function percentChangeTenths(current, previous) {
  if (previous <= 0n) return null;
  const delta = current - previous;
  const absolute = delta < 0n ? -delta : delta;
  const tenths = (absolute * 1000n + previous / 2n) / previous;
  return Number(tenths) * (delta < 0n ? -1 : 1);
}

/**
 * Produces deterministic, explainable insights from pre-aggregated corporate
 * expense rows. Amounts remain decimal strings so BigInt values never lose
 * precision in JSON responses.
 */
export function buildCorporateFinancialInsights({ currentRows, previousRows, currency, currentPeriod, previousPeriod }) {
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    throw new TypeError("A valid ISO currency code is required.");
  }
  const current = aggregateApproved(currentRows);
  const previous = aggregateApproved(previousRows);
  const insights = [];

  for (const [category, now] of current) {
    if (now.expenseCount < MIN_COMPARABLE_EXPENSES || now.amountMinor <= 0n) continue;
    const before = previous.get(category);
    if (!before || before.amountMinor <= 0n) {
      insights.push({
        id: `new-category:${category}`,
        type: "NEW_CATEGORY_SPEND",
        severity: "info",
        title: `New approved spend in ${category}`,
        description: "This category has approved spend in the current period and no approved spend in the comparison period.",
        category,
        currency,
        current: { amountMinor: now.amountMinor.toString(), expenseCount: now.expenseCount },
        previous: { amountMinor: "0", expenseCount: before?.expenseCount ?? 0 },
        changePercentTenths: null,
        evidence: { currentPeriod, previousPeriod, rule: "At least two approved expenses; no prior-period approved spend." },
      });
      continue;
    }
    if (before.expenseCount < MIN_COMPARABLE_EXPENSES) continue;
    const change = percentChangeTenths(now.amountMinor, before.amountMinor);
    if (change === null || Math.abs(change) < CHANGE_THRESHOLD_TENTHS) continue;
    const increased = change > 0;
    insights.push({
      id: `category-change:${category}`,
      type: increased ? "CATEGORY_SPEND_INCREASE" : "CATEGORY_SPEND_DECREASE",
      severity: Math.abs(change) >= 500 ? "warning" : "info",
      title: `${category} spend ${increased ? "increased" : "decreased"}`,
      description: `Approved spend ${increased ? "rose" : "fell"} by ${(Math.abs(change) / 10).toFixed(1)}% versus the comparison period.`,
      category,
      currency,
      current: { amountMinor: now.amountMinor.toString(), expenseCount: now.expenseCount },
      previous: { amountMinor: before.amountMinor.toString(), expenseCount: before.expenseCount },
      changePercentTenths: change,
      evidence: { currentPeriod, previousPeriod, rule: "At least two approved expenses in each period; absolute change of at least 20%." },
    });
  }

  return insights
    .sort((a, b) => {
      const left = Math.abs(a.changePercentTenths ?? 10000);
      const right = Math.abs(b.changePercentTenths ?? 10000);
      return right - left || a.category.localeCompare(b.category);
    })
    .slice(0, 10);
}
