import Decimal from "decimal.js";
import { ValidationError } from "@/lib/errors";

// Isolated Decimal constructor: does not touch global Decimal config (Prisma ships its own).
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

const MAX_INTEGER_DIGITS = 12;

/** Convert a number | string | Prisma Decimal to a Decimal, or throw ValidationError. */
export function toDecimal(value) {
  if (value === null || value === undefined || value === "") {
    throw new ValidationError("Amount is required");
  }
  try {
    const d = new D(typeof value === "number" ? String(value) : value.toString());
    if (!d.isFinite()) throw new Error("not finite");
    return d;
  } catch {
    throw new ValidationError("Invalid amount");
  }
}

/**
 * Strictly parse user-entered money: at most 2 decimal places, bounded size,
 * positive by default. Rejects NaN, exponents, hex, and 3+ decimals instead of rounding silently.
 */
export function parseMoneyInput(value, { allowNegative = false, allowZero = false } = {}) {
  if (value === null || value === undefined || value === "") {
    throw new ValidationError("Amount is required");
  }
  const text = String(value).trim();
  const pattern = allowNegative ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/;
  if (!pattern.test(text)) {
    throw new ValidationError("Enter a valid amount with at most 2 decimal places");
  }
  const d = new D(text);
  if (d.abs().trunc().toString().length > MAX_INTEGER_DIGITS) {
    throw new ValidationError("Amount is too large");
  }
  if (!allowZero && d.isZero()) throw new ValidationError("Amount must be greater than zero");
  return d;
}

/** Signed effect of a transaction on its account balance. */
export function signedAmount(type, amount) {
  const d = toDecimal(amount);
  if (type === "EXPENSE") return d.neg();
  if (type === "INCOME") return d;
  throw new ValidationError("Invalid transaction type");
}

export function sumDecimals(values) {
  return values.reduce((acc, v) => acc.plus(toDecimal(v)), new D(0));
}

/** percent (0-100+) of `part` relative to `whole`; 0 when whole is zero. Returns a JS number for display only. */
export function percentOf(part, whole) {
  const w = toDecimal(whole);
  if (w.isZero()) return 0;
  return toDecimal(part).div(w).times(100).toDecimalPlaces(2).toNumber();
}

/** Serialization boundary: only convert to JS number when sending to the client for display. */
export function toNumber(value) {
  return toDecimal(value).toNumber();
}

export function toMoneyString(value) {
  return toDecimal(value).toFixed(2);
}
