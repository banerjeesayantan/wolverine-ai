import { describe, expect, it } from "vitest";
import { buildCorporateFinancialInsights } from "@/lib/corporate/financial-insights";

const row = (category, amountMinor, count, status = "approved") => ({
  category, status, _sum: { amountMinor: BigInt(amountMinor) }, _count: { _all: count },
});

describe("corporate financial insights", () => {
  const periods = {
    currentPeriod: { from: "2026-02-01", to: "2026-02-28" },
    previousPeriod: { from: "2026-01-04", to: "2026-01-31" },
  };

  it("detects material category increases with exact minor-unit evidence", () => {
    const result = buildCorporateFinancialInsights({
      ...periods, currency: "INR",
      currentRows: [row("Travel", "18000", 3), row("Travel", "50000", 1, "pending")],
      previousRows: [row("Travel", "10000", 2)],
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      type: "CATEGORY_SPEND_INCREASE", category: "Travel",
      current: { amountMinor: "18000", expenseCount: 3 },
      previous: { amountMinor: "10000", expenseCount: 2 },
      changePercentTenths: 800,
    });
  });

  it("reports new category spend only with at least two approved expenses", () => {
    const result = buildCorporateFinancialInsights({
      ...periods, currency: "USD",
      currentRows: [row("Software", "9000", 2)],
      previousRows: [],
    });
    expect(result[0]).toMatchObject({ type: "NEW_CATEGORY_SPEND", current: { amountMinor: "9000" } });
  });

  it("ignores small movements, single-expense samples, and non-approved spend", () => {
    const result = buildCorporateFinancialInsights({
      ...periods, currency: "EUR",
      currentRows: [row("Meals", "11000", 2), row("Equipment", "999999", 1), row("Cloud", "5000", 9, "pending")],
      previousRows: [row("Meals", "10000", 2)],
    });
    expect(result).toEqual([]);
  });

  it("preserves large BigInt values and sorts strongest movements first", () => {
    const result = buildCorporateFinancialInsights({
      ...periods, currency: "INR",
      currentRows: [row("A", "18014398509482000", 2), row("B", "500", 2)],
      previousRows: [row("A", "9007199254741000", 2), row("B", "1000", 2)],
    });
    expect(result[0].category).toBe("A");
    expect(result[0].current.amountMinor).toBe("18014398509482000");
  });

  it("rejects invalid currency codes", () => {
    expect(() => buildCorporateFinancialInsights({
      ...periods, currency: "rupees", currentRows: [], previousRows: [],
    })).toThrow("valid ISO currency");
  });
});
