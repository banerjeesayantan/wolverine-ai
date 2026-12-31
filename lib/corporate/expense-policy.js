export function evaluateExpensePolicy(expense, policy) {
  if (!policy) return [];
  const flags = [];
  const amount = BigInt(expense.amountMinor);
  if (policy.maxExpenseMinor !== null && policy.maxExpenseMinor !== undefined) {
    const maximum = BigInt(policy.maxExpenseMinor);
    if (amount > maximum) {
      flags.push({
        code: "EXPENSE_LIMIT_EXCEEDED",
        severity: "warning",
        message: "Expense exceeds the organization's configured per-expense limit.",
        observedMinor: amount.toString(),
        limitMinor: maximum.toString(),
      });
    }
  }
  const allowed = Array.isArray(policy.allowedCategories) ? policy.allowedCategories : [];
  if (allowed.length && !allowed.some((category) => category.toLowerCase() === String(expense.category).trim().toLowerCase())) {
    flags.push({
      code: "CATEGORY_NOT_ALLOWED",
      severity: "warning",
      message: "Expense category is not included in the organization's allowed categories.",
    });
  }
  return flags;
}
