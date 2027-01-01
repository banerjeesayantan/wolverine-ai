import { describe, expect, it } from "vitest";
import { budgetAllocationTotal, safeMinorNumber, stableJson, summarizeBudgetUsage } from "@/lib/corporate/budgets";
import { summarizeProjectBudgetUsage } from "@/lib/corporate/project-budgets";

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


describe("corporate budget actuals and commitments", () => {
  it("counts approved expenses as actuals and open expenses as commitments", () => {
    const usage = summarizeBudgetUsage(
      [
        { departmentId: "engineering", allocatedMinor: 100_000 },
        { departmentId: "sales", allocatedMinor: 50_000 },
      ],
      [
        { departmentId: "engineering", amountMinor: 12_500, status: "approved" },
        { departmentId: "engineering", amountMinor: 5_000, status: "pending" },
        { departmentId: "sales", amountMinor: 7_500, status: "in_review" },
        { departmentId: "sales", amountMinor: 2_000, status: "flagged" },
        { departmentId: "sales", amountMinor: 9_000, status: "rejected" },
      ],
    );
    expect(usage.actualMinor).toBe(12_500n);
    expect(usage.committedMinor).toBe(14_500n);
    expect(usage.departments).toEqual([
      { departmentId: "engineering", allocatedMinor: 100_000n, actualMinor: 12_500n, committedMinor: 5_000n, remainingMinor: 82_500n },
      { departmentId: "sales", allocatedMinor: 50_000n, actualMinor: 0n, committedMinor: 9_500n, remainingMinor: 40_500n },
    ]);
  });

  it("uses exact BigInt totals beyond JavaScript's safe integer range", () => {
    const usage = summarizeBudgetUsage([], [
      { departmentId: "unallocated", amountMinor: "9007199254740993", status: "approved" },
    ]);
    expect(usage.actualMinor).toBe(9_007_199_254_740_993n);
  });

  it("rejects unsafe conversion to JSON number", () => {
    expect(() => safeMinorNumber(9_007_199_254_740_993n)).toThrow(RangeError);
  });
});


describe("budget usage allocation boundaries", () => {
  it("keeps spend in unallocated departments visible without charging it to a department allocation", () => {
    const usage = summarizeBudgetUsage(
      [{ departmentId: "engineering", allocatedMinor: 20_000 }],
      [
        { departmentId: "sales", amountMinor: 3_000, status: "approved" },
        { departmentId: "sales", amountMinor: 2_000, status: "pending" },
      ],
    );
    expect(usage.actualMinor).toBe(3_000n);
    expect(usage.committedMinor).toBe(2_000n);
    expect(usage.unallocatedActualMinor).toBe(3_000n);
    expect(usage.unallocatedCommittedMinor).toBe(2_000n);
    expect(usage.departments[0]).toEqual({
      departmentId: "engineering", allocatedMinor: 20_000n,
      actualMinor: 0n, committedMinor: 0n, remainingMinor: 20_000n,
    });
  });
});

describe("corporate project budget performance", () => {
  it("calculates actuals, commitments, and remaining budget with exact minor units", () => {
    const usage = summarizeProjectBudgetUsage(100_000n, [
      { amountMinor: 32_500n, status: "approved" },
      { amountMinor: 12_000n, status: "pending" },
      { amountMinor: 3_500n, status: "in_review" },
      { amountMinor: 1_000n, status: "flagged" },
      { amountMinor: 9_000n, status: "rejected" },
    ]);
    expect(usage).toEqual({
      actualMinor: 32_500n, committedMinor: 16_500n,
      remainingMinor: 51_000n, utilizationPercent: 32.5, expenseCount: 5,
    });
  });

  it("keeps overspend visible instead of clamping remaining budget to zero", () => {
    const usage = summarizeProjectBudgetUsage(10_000n, [
      { amountMinor: 8_000n, status: "approved" },
      { amountMinor: 4_000n, status: "pending" },
    ]);
    expect(usage.remainingMinor).toBe(-2_000n);
    expect(usage.utilizationPercent).toBe(80);
  });

  it("rejects non-positive project budget totals", () => {
    expect(() => summarizeProjectBudgetUsage(0n, [])).toThrow(RangeError);
  });
});
