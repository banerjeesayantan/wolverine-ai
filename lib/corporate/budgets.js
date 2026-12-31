export function stableJson(value) {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableJson(value[key])]));
  }
  return value;
}

export function budgetAllocationTotal(allocations) {
  return allocations.reduce((total, allocation) => total + BigInt(allocation.allocatedMinor), 0n);
}


export function summarizeBudgetUsage(allocations, expenses) {
  const byDepartment = new Map(allocations.map((allocation) => [
    allocation.departmentId,
    { allocatedMinor: BigInt(allocation.allocatedMinor), actualMinor: 0n, committedMinor: 0n },
  ]));
  let actualMinor = 0n;
  let committedMinor = 0n;
  let unallocatedActualMinor = 0n;
  let unallocatedCommittedMinor = 0n;

  for (const expense of expenses) {
    const amount = BigInt(expense.amountMinor);
    const department = byDepartment.get(expense.departmentId);
    if (expense.status === "approved") {
      actualMinor += amount;
      if (department) department.actualMinor += amount;
      else unallocatedActualMinor += amount;
    } else if (["pending", "in_review", "flagged"].includes(expense.status)) {
      committedMinor += amount;
      if (department) department.committedMinor += amount;
      else unallocatedCommittedMinor += amount;
    }
  }

  const departments = [...byDepartment.entries()].map(([departmentId, values]) => ({
    departmentId,
    ...values,
    remainingMinor: values.allocatedMinor - values.actualMinor - values.committedMinor,
  }));

  return {
    actualMinor,
    committedMinor,
    unallocatedActualMinor,
    unallocatedCommittedMinor,
    departments,
  };
}

export function safeMinorNumber(value) {
  const amount = BigInt(value);
  if (amount > BigInt(Number.MAX_SAFE_INTEGER) || amount < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError("Money amount exceeds the safe integer API range.");
  }
  return Number(amount);
}
