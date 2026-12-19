import { describe, it, expect, vi } from "vitest";
import { parseRatesResponse, fetchRates } from "@/services/fx/provider";

describe("rate provider adapter", () => {
  const ok = { amount: 1, base: "USD", date: "2026-12-17", rates: { EUR: 0.92, INR: 84.1 } };
  it("parses rows with the provider's publication date as the rate timestamp", () => {
    const rows = parseRatesResponse(ok, "USD");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ base: "USD", quote: "EUR", rate: "0.92", asOf: new Date("2026-12-17T00:00:00Z") });
  });
  it("drops junk values and rejects malformed responses", () => {
    expect(parseRatesResponse({ ...ok, rates: { EUR: 0.92, XXX1: 1, BAD: -2, NAN: "x", ZERO: 0 } }, "USD")).toHaveLength(1);
    expect(() => parseRatesResponse({ ...ok, rates: { EUR: -1 } }, "USD")).toThrow(/no usable rates/);
    expect(() => parseRatesResponse({ base: "EUR", date: "2026-12-17", rates: {} }, "USD")).toThrow(/Unexpected/);
    expect(() => parseRatesResponse({ ...ok, date: "yesterday" }, "USD")).toThrow(/Unexpected/);
    expect(() => parseRatesResponse(null, "USD")).toThrow();
  });
  it("builds a validated request URL and surfaces provider errors", async () => {
    const f = vi.fn(async () => ({ ok: true, json: async () => ok }));
    await fetchRates("USD", ["EUR", "INR"], f);
    expect(f.mock.calls[0][0]).toBe("https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR,INR");
    await expect(fetchRates("USD", ["EUR"], async () => ({ ok: false, status: 503 }))).rejects.toThrow(/503/);
    await expect(fetchRates("usd", ["EUR"], f)).rejects.toThrow(/Invalid currency/);
    await expect(fetchRates("USD", ["EUR&evil=1"], f)).rejects.toThrow(/Invalid currency/);
  });
});
