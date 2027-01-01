import { describe, expect, it } from "vitest";
import { evaluateExpensePolicy } from "@/lib/corporate/expense-policy";

describe("corporate expense policy evaluation", () => {
  it("does not flag an expense that satisfies the configured policy", () => {
    expect(evaluateExpensePolicy(
      { amountMinor: 5000n, category: "Travel" },
      { maxExpenseMinor: 10000n, allowedCategories: ["Travel", "Meals"] },
    )).toEqual([]);
  });

  it("flags amounts above the configured maximum using exact minor-unit arithmetic", () => {
    const flags = evaluateExpensePolicy(
      { amountMinor: "9007199254740993", category: "Travel" },
      { maxExpenseMinor: "9007199254740992", allowedCategories: [] },
    );
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      code: "EXPENSE_LIMIT_EXCEEDED",
      severity: "warning",
      observedMinor: "9007199254740993",
      limitMinor: "9007199254740992",
    });
  });

  it("flags categories outside a case-insensitive allowlist", () => {
    const flags = evaluateExpensePolicy(
      { amountMinor: 1000, category: "Entertainment" },
      { maxExpenseMinor: null, allowedCategories: ["Travel", "Meals"] },
    );
    expect(flags.map((flag) => flag.code)).toEqual(["CATEGORY_NOT_ALLOWED"]);
  });

  it("returns no flags when no organization policy exists", () => {
    expect(evaluateExpensePolicy({ amountMinor: 1000, category: "Other" }, null)).toEqual([]);
  });
});
