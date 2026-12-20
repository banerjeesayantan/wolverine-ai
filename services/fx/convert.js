import { D, toDecimal } from "@/lib/money";
import { ValidationError } from "@/lib/errors";
import { SUPPORTED_CURRENCIES } from "@/lib/currencies";

// Pure, deterministic FX maths. Rates always come from stored ExchangeRate rows
// (or the rate recorded on a transaction); nothing here fetches or invents a rate.

const CODE = /^[A-Z]{3}$/;
export function assertCurrency(code) {
  if (typeof code !== "string" || !CODE.test(code) || !SUPPORTED_CURRENCIES.includes(code)) {
    throw new ValidationError(`Invalid currency code or unsupported currency: ${code}`);
  }
  return code;
}

export function convertAmount(amount, rate) {
  const r = toDecimal(rate);
  if (r.lte(0)) throw new ValidationError("Exchange rate must be positive");
  return toDecimal(amount).times(r).toDecimalPlaces(2);
}

/**
 * Choose the most recent stored rate at or before `asOf` for base->quote.
 * Falls back to the inverse of quote->base. Rejects rates older than `maxAgeMs` so a stale
 * rate is never silently applied.
 */
export function pickRate(rates, base, quote, asOf = new Date(), { maxAgeMs = 7 * 24 * 3600 * 1000 } = {}) {
  assertCurrency(base); assertCurrency(quote);
  if (base === quote) return { rate: new D(1), asOf: new Date(asOf), inverse: false, identity: true };
  const at = new Date(asOf).getTime();
  const latest = (b, q) =>
    rates.filter((r) => r.base === b && r.quote === q && new Date(r.asOf).getTime() <= at)
         .sort((x, y) => new Date(y.asOf) - new Date(x.asOf))[0];
  const direct = latest(base, quote);
  const inverse = direct ? null : latest(quote, base);
  const hit = direct ?? inverse;
  if (!hit) throw new ValidationError(`No exchange rate available for ${base}/${quote}`);
  if (at - new Date(hit.asOf).getTime() > maxAgeMs) throw new ValidationError(`Exchange rate for ${base}/${quote} is stale`);
  const rate = direct ? toDecimal(hit.rate) : new D(1).div(toDecimal(hit.rate));
  return { rate, asOf: new Date(hit.asOf), inverse: !direct, identity: false };
}

/** Value accounts in the base currency; reports (never guesses) currencies with no usable rate. */
export function valuePortfolio(accounts, baseCurrency, rates, asOf = new Date(), opts) {
  assertCurrency(baseCurrency);
  const byCurrency = new Map();
  for (const a of accounts) {
    const cur = a.currency || baseCurrency;
    byCurrency.set(cur, (byCurrency.get(cur) ?? new D(0)).plus(toDecimal(a.balance)));
  }
  let total = new D(0);
  const lines = [], missing = [];
  for (const [currency, native] of byCurrency) {
    try {
      const { rate, asOf: rateAt } = pickRate(rates, currency, baseCurrency, asOf, opts);
      const value = native.times(rate).toDecimalPlaces(2);
      total = total.plus(value);
      lines.push({ currency, native: native.toFixed(2), rate: rate.toString(), rateAt, value: value.toFixed(2) });
    } catch (e) {
      missing.push({ currency, native: native.toFixed(2), reason: e.message });
    }
  }
  const exposure = lines.map((l) => ({
    currency: l.currency,
    share: total.isZero() ? 0 : new D(l.value).div(total).times(100).toDecimalPlaces(2).toNumber(),
  }));
  return { baseCurrency, total: total.toFixed(2), lines, exposure, missing };
}

/** Unrealised FX gain/loss on a foreign-currency amount, in the account currency. */
export function fxGainLoss(originalAmount, appliedRate, currentRate) {
  return toDecimal(originalAmount).times(toDecimal(currentRate).minus(toDecimal(appliedRate))).toDecimalPlaces(2);
}

/** Cost of each quote relative to the mid-market conversion (positive = you receive less than mid). */
export function compareConversionCost(amount, midRate, quotes) {
  const mid = convertAmount(amount, midRate);
  return quotes
    .map((q) => {
      const gross = toDecimal(amount).times(toDecimal(q.rate));
      const fee = toDecimal(q.feePercent ?? 0).div(100).times(toDecimal(amount)).plus(toDecimal(q.flatFee ?? 0));
      const received = gross.minus(fee.times(toDecimal(q.rate))).toDecimalPlaces(2);
      const cost = mid.minus(received).toDecimalPlaces(2);
      return { name: q.name, received: received.toFixed(2), costVsMid: cost.toFixed(2), costPercent: mid.isZero() ? 0 : cost.div(mid).times(100).toDecimalPlaces(2).toNumber() };
    })
    .sort((a, b) => new D(a.costVsMid).comparedTo(new D(b.costVsMid)));
}
