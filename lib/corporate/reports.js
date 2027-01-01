export function classifyCorporateExpenseStatus(status) {
  if (status === "approved") return "actual";
  if (["pending", "in_review", "flagged"].includes(status)) return "committed";
  if (status === "rejected") return "rejected";
  return "other";
}

export function addCorporateReportAmount(target, status, amountMinor, count = 0) {
  const bucket = classifyCorporateExpenseStatus(status);
  target[`${bucket}Minor`] = BigInt(target[`${bucket}Minor`] || 0n) + BigInt(amountMinor || 0);
  if (typeof target.expenseCount === "number") target.expenseCount += count;
  return target;
}

export function createCorporateReportTotals() {
  return { actualMinor: 0n, committedMinor: 0n, rejectedMinor: 0n, otherMinor: 0n };
}
