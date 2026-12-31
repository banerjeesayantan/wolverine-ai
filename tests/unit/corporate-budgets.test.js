import { describe, expect, it } from "vitest";
import { budgetAllocationTotal, stableJson } from "@/lib/corporate/budgets";

describe("corporate budget invariants", () => {
  it("compares persisted JSON snapshots independently of object key ordering", () => {
    const left = { name: "FY27", allocations: [{ departmentId: "d1", allocatedMinor: 1250 }] };
    const right = { allocations: [{ allocatedMinor: 1250, departmentId: "d1" }], name: "FY27" };
    expect(JSON.stringify(stableJson(left))).toBe(JSON.stringify(stableJson(right)));
  });

  it("sums allocation minor units with exact BigInt arithmetic", () => {
    expect(budgetAllocationTotal([
      { departmentId: "d1", allocatedMinor: 9_000_000_000_000 },
      { departmentId: "d2", allocatedMinor: 1_000_000_000_000 },
    ])).toBe(10_000_000_000_000n);
  });

  it("does not round large integer allocations", () => {
    const total = budgetAllocationTotal([
      { departmentId: "d1", allocatedMinor: 9_007_199_254_740 },
      { departmentId: "d2", allocatedMinor: 1 },
    ]);
    expect(total).toBe(9_007_199_254_741n);
  });
});
