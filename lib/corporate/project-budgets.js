export function summarizeProjectBudgetUsage(totalMinor, expenses) {
  const total = BigInt(totalMinor);
  if (total <= 0n) throw new RangeError("Project budget total must be positive.");
  const actualMinor = expenses
    .filter((expense) => expense.status === "approved")
    .reduce((sum, expense) => sum + BigInt(expense.amountMinor), 0n);
  const committedMinor = expenses
    .filter((expense) => ["pending", "in_review", "flagged"].includes(expense.status))
    .reduce((sum, expense) => sum + BigInt(expense.amountMinor), 0n);
  const utilizationTenths = (actualMinor * 1000n + total / 2n) / total;
  return {
    actualMinor,
    committedMinor,
    remainingMinor: total - actualMinor - committedMinor,
    utilizationPercent: Number(utilizationTenths) / 10,
    expenseCount: expenses.length,
  };
}
