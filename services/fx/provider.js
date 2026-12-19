import { ValidationError } from "@/lib/errors";
import { assertCurrency } from "./convert";

// Exchange-rate provider adapter (Frankfurter, which republishes European Central Bank reference rates).
// Informational reference rates only: NOT executable trading/transfer quotes.
// Response shape assumed: { base: "USD", date: "YYYY-MM-DD", rates: { EUR: 0.92, ... } } (verify against the live API).

export const PROVIDER_NAME = "frankfurter (ECB reference rates)";

export function parseRatesResponse(json, base) {
  assertCurrency(base);
  if (!json || json.base !== base || !/^\d{4}-\d{2}-\d{2}$/.test(json.date ?? "") || typeof json.rates !== "object" || json.rates === null) {
    throw new ValidationError("Unexpected exchange-rate response");
  }
  const asOf = new Date(`${json.date}T00:00:00Z`);
  const rows = [];
  for (const [quote, rate] of Object.entries(json.rates)) {
    if (!/^[A-Z]{3}$/.test(quote) || typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) continue; // skip junk, never store it
    rows.push({ base, quote, rate: String(rate), asOf, source: PROVIDER_NAME });
  }
  if (rows.length === 0) throw new ValidationError("Exchange-rate response contained no usable rates");
  return rows;
}

export async function fetchRates(base, symbols, fetchImpl = fetch) {
  assertCurrency(base);
  symbols.forEach(assertCurrency);
  const url = `https://api.frankfurter.dev/v1/latest?base=${base}&symbols=${symbols.join(",")}`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Rate provider responded ${res.status}`);
  return parseRatesResponse(await res.json(), base);
}
