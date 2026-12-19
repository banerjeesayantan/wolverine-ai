import { toNumber } from "@/lib/money";

/** Convert Decimal fields to numbers at the client boundary (display only; never do arithmetic on the result). */
export function serializeDecimals(obj) {
  if (!obj) return obj;
  const out = { ...obj };
  if (obj.balance != null) out.balance = toNumber(obj.balance);
  if (obj.amount != null) out.amount = toNumber(obj.amount);
  return out;
}
