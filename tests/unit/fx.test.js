import { describe, it, expect } from "vitest";
import { convertAmount, pickRate, valuePortfolio, fxGainLoss, compareConversionCost, assertCurrency } from "@/services/fx/convert";
import { normalizeTransactions } from "@/services/fx/analytics";

const T = (s) => new Date(s);
const rates = [
  { base: "EUR", quote: "USD", rate: "1.0800", asOf: T("2026-12-10T00:00:00Z") },
  { base: "EUR", quote: "USD", rate: "1.1000", asOf: T("2026-12-17T00:00:00Z") },
  { base: "USD", quote: "INR", rate: "84.00", asOf: T("2026-12-17T00:00:00Z") },
];
const NOW = T("2026-12-18T00:00:00Z");

describe("fx conversion", () => {
  it("converts with exact decimals and half-up rounding", () => {
    expect(convertAmount("100.00", "1.1").toString()).toBe("110");
    expect(convertAmount("0.05", "1.1").toString()).toBe("0.06"); // 0.055 -> 0.06
    expect(() => convertAmount("1", "0")).toThrow();
  });
  it("validates currency codes", () => {
    expect(assertCurrency("USD")).toBe("USD");
    for (const bad of ["usd", "US", "USDX", "", null, "12$"]) expect(() => assertCurrency(bad)).toThrow();
  });
  it("picks the latest rate at or before the as-of time (history respected)", () => {
    expect(pickRate(rates, "EUR", "USD", T("2026-12-12T00:00:00Z")).rate.toString()).toBe("1.08");
    expect(pickRate(rates, "EUR", "USD", NOW).rate.toString()).toBe("1.1");
  });
  it("uses the inverse when only the opposite pair is stored", () => {
    const r = pickRate(rates, "INR", "USD", NOW);
    expect(r.inverse).toBe(true);
    expect(r.rate.toDecimalPlaces(6).toString()).toBe("0.011905");
  });
  it("identity needs no stored rate; unknown pairs and stale rates are rejected", () => {
    expect(pickRate([], "USD", "USD").identity).toBe(true);
    expect(() => pickRate(rates, "USD", "JPY", NOW)).toThrow(/No exchange rate/);
    expect(() => pickRate(rates, "EUR", "USD", T("2027-02-01T00:00:00Z"))).toThrow(/stale/);
  });
  it("never uses a rate from the future", () => {
    expect(() => pickRate(rates, "EUR", "USD", T("2026-12-01T00:00:00Z"))).toThrow(/No exchange rate/);
  });
});

describe("transaction analytics currency normalization", () => {
  it("converts account-currency transaction amounts into the reporting currency", () => {
    const rows = normalizeTransactions([
      { id: "usd", amount: "10.00", account: { currency: "USD" } },
      { id: "eur", amount: "100.00", account: { currency: "EUR" } },
      { id: "inr", amount: "840.00", account: { currency: "INR" } },
    ], "USD", rates, NOW);
    expect(rows.map((row) => row.amount)).toEqual(["10.00", "110.00", "10.00"]);
    expect(rows[1]).toMatchObject({ fxConverted: true, analyticsCurrency: "USD", fxMissing: false });
  });

  it("marks missing or stale rates so analytics can exclude rather than mix currencies", () => {
    const rows = normalizeTransactions([
      { id: "jpy", amount: "1000", account: { currency: "JPY" } },
    ], "USD", rates, NOW);
    expect(rows[0]).toMatchObject({ fxMissing: true, accountCurrency: "JPY" });
  });
});

describe("portfolio valuation & exposure", () => {
  const accounts = [
    { currency: "USD", balance: "1000.00" },
    { currency: "EUR", balance: "500.00" },
    { currency: "EUR", balance: "500.00" },
    { currency: "JPY", balance: "90000.00" },
  ];
  it("values in base currency, aggregates by currency, reports missing rates instead of guessing", () => {
    const v = valuePortfolio(accounts, "USD", rates, NOW);
    expect(v.total).toBe("2100.00"); // 1000 + 1000 EUR * 1.10
    expect(v.lines.find((l) => l.currency === "EUR").value).toBe("1100.00");
    expect(v.missing.map((m) => m.currency)).toEqual(["JPY"]);
    expect(v.exposure.find((e) => e.currency === "EUR").share).toBe(52.38);
    expect(v.exposure.reduce((a, e) => a + e.share, 0)).toBeCloseTo(100, 1);
  });
  it("records the rate timestamp used", () => {
    expect(valuePortfolio(accounts, "USD", rates, NOW).lines.find((l) => l.currency === "EUR").rateAt).toEqual(T("2026-12-17T00:00:00Z"));
  });
});

describe("gain/loss and conversion cost", () => {
  it("computes unrealised FX gain/loss", () => {
    expect(fxGainLoss("1000", "1.08", "1.10").toString()).toBe("20");
    expect(fxGainLoss("1000", "1.10", "1.08").toString()).toBe("-20");
  });
  it("ranks providers by cost against mid-market", () => {
    const r = compareConversionCost("1000", "1.10", [
      { name: "Bank", rate: "1.06", feePercent: 0, flatFee: 0 },
      { name: "Fintech", rate: "1.095", feePercent: 0.5, flatFee: 0 },
      { name: "Mid", rate: "1.10", feePercent: 0, flatFee: 0 },
    ]);
    expect(r[0].name).toBe("Mid");
    expect(r[0].costVsMid).toBe("0.00");
    expect(r.map((x) => x.name)).toEqual(["Mid", "Fintech", "Bank"]);
    expect(r[2].costVsMid).toBe("40.00");
  });
});
