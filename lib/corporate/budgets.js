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
