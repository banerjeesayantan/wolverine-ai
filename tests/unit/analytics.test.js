import { describe, it, expect } from "vitest";
import { monthlySummary, cashFlowSeries, budgetStatus, detectAnomalies, forecastCashFlow, monthRange, monthKey } from "@/services/analytics/engine";

let n = 0;
const tx = (type, amount, date, category = "food", extra = {}) => ({ id: `t${++n}`, type, amount, date: new Date(date), category, status: "COMPLETED", ...extra });

describe("monthlySummary", () => {
  const txs = [
    tx("INCOME", "3000.00", "2026-12-01T10:00:00Z", "salary"),
    tx("EXPENSE", "0.10", "2026-12-02T10:00:00Z", "food"),
    tx("EXPENSE", "0.20", "2026-12-03T10:00:00Z", "food"),
    tx("EXPENSE", "900.00", "2026-12-31T23:59:59Z", "housing"), // last second of the month is included
    tx("EXPENSE", "50.00", "2026-11-30T23:59:59Z", "food"),   // previous month
    tx("EXPENSE", "70.00", "2026-12-05T10:00:00Z", "food", { status: "FAILED" }),
  ];
  it("sums exactly, buckets by UTC month, ignores failed transactions", () => {
    const s = monthlySummary(txs, "2026-12");
    expect(s.income).toBe("3000.00");
    expect(s.expense).toBe("900.30");
    expect(s.net).toBe("2099.70");
    expect(s.savingsRate).toBe(69.99);
    expect(s.byCategory.map((c) => c.category)).toEqual(["housing", "food"]);
    expect(s.byCategory[1].total).toBe("0.30");
  });
  it("excludes transactions that cannot be converted into the reporting currency", () => {
    const unavailable = tx("EXPENSE", "500.00", "2026-12-04T10:00:00Z", "travel", { fxMissing: true });
    const s = monthlySummary([unavailable], "2026-12");
    expect(s.expense).toBe("0.00");
    expect(s.byCategory).toEqual([]);
  });
  it("handles empty months without dividing by zero", () => {
    const s = monthlySummary([], "2026-12");
    expect(s).toMatchObject({ income: "0.00", expense: "0.00", net: "0.00", savingsRate: null, byCategory: [] });
  });
});

describe("cash flow series", () => {
  it("returns consecutive months across a year boundary", () => {
    expect(monthRange("2027-02", 4)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(monthKey(new Date("2026-12-31T23:59:59Z"))).toBe("2026-12");
  });
  it("includes zero months", () => {
    const s = cashFlowSeries([tx("EXPENSE", "10", "2026-12-02T00:00:00Z")], "2026-12", 2);
    expect(s).toEqual([{ month: "2026-11", income: "0.00", expense: "0.00", net: "0.00" }, { month: "2026-12", income: "0.00", expense: "10.00", net: "-10.00" }]);
  });
});

describe("budgetStatus", () => {
  it("classifies OK / WARNING / OVER at the boundaries", () => {
    expect(budgetStatus("1000", "799.99").status).toBe("OK");
    expect(budgetStatus("1000", "800").status).toBe("WARNING");
    expect(budgetStatus("1000", "1000").status).toBe("OVER");
    expect(budgetStatus("1000", "1250.50")).toMatchObject({ remaining: "-250.50", percentUsed: 125.05, status: "OVER" });
  });
  it("handles a zero budget", () => expect(budgetStatus("0", "10").percentUsed).toBe(0));
});

describe("detectAnomalies", () => {
  const base = ["20", "22", "19", "21", "23", "20", "18"].map((a, i) => tx("EXPENSE", a, `2026-1${i % 3}-0${i + 1}T00:00:00Z`, "food"));
  it("flags an outlier with evidence and an explanation", () => {
    const outlier = tx("EXPENSE", "400.00", "2026-12-10T00:00:00Z", "food");
    const a = detectAnomalies([...base, outlier]);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ transactionId: outlier.id, category: "food", amount: "400.00", typicalAmount: "20.50" });
    expect(a[0].score).toBeGreaterThan(3.5);
    expect(a[0].reason).toMatch(/19\.5x/);
  });
  it("does not flag normal variation, income, or categories with too little history", () => {
    expect(detectAnomalies(base)).toEqual([]);
    expect(detectAnomalies([tx("EXPENSE", "1", "2026-12-01T00:00:00Z", "rare"), tx("EXPENSE", "999", "2026-12-02T00:00:00Z", "rare")])).toEqual([]);
    expect(detectAnomalies([...base, tx("INCOME", "9999", "2026-12-02T00:00:00Z", "food")])).toEqual([]);
  });
  it("copes with perfectly regular spending (MAD = 0)", () => {
    const flat = Array.from({ length: 6 }, (_, i) => tx("EXPENSE", "10", `2026-12-0${i + 1}T00:00:00Z`, "sub"));
    expect(detectAnomalies(flat)).toEqual([]);
    expect(detectAnomalies([...flat, tx("EXPENSE", "100", "2026-12-09T00:00:00Z", "sub")])).toHaveLength(1);
  });
});

describe("forecastCashFlow", () => {
  const series = [
    { month: "2026-09", income: "3000.00", expense: "2000.00", net: "1000.00" },
    { month: "2026-10", income: "3000.00", expense: "2400.00", net: "600.00" },
    { month: "2026-11", income: "3000.00", expense: "2200.00", net: "800.00" },
    { month: "2026-12", income: "3000.00", expense: "2600.00", net: "400.00" },
  ];
  it("projects the mean of recent months with an observed range, and says how", () => {
    const f = forecastCashFlow(series, 2);
    expect(f.sufficientData).toBe(true);
    expect(f.months.map((m) => m.month)).toEqual(["2027-01", "2027-02"]);
    expect(f.months[0]).toMatchObject({ income: "3000.00", expense: "2400.00", net: "600.00", netLow: "400.00", netHigh: "1000.00" });
    expect(f.method).toMatch(/last 3/);
  });
  it("refuses to forecast without enough history", () => {
    const f = forecastCashFlow(series.slice(0, 2).map((s) => s), 3);
    expect(f.sufficientData).toBe(false);
    expect(forecastCashFlow([{ month: "2026-12", income: "0.00", expense: "0.00", net: "0.00" }], 3).sufficientData).toBe(false);
  });
});
