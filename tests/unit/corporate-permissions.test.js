import { describe, expect, it } from "vitest";
import { canDecideExpenses, canManageDepartments, canManageMembers, canSubmitExpenses } from "@/lib/corporate/permissions";

describe("corporate organization role permissions", () => {
  it("grants owners, admins, and finance managers finance administration", () => {
    for (const role of ["OWNER", "ADMIN", "FINANCE_MANAGER"]) {
      expect(canManageDepartments(role)).toBe(true);
      expect(canManageMembers(role)).toBe(role === "OWNER" || role === "ADMIN");
      expect(canSubmitExpenses(role)).toBe(true);
      expect(canDecideExpenses(role)).toBe(true);
    }
  });

  it("allows approvers to decide but not change department allocations", () => {
    expect(canManageDepartments("APPROVER")).toBe(false);
    expect(canManageMembers("APPROVER")).toBe(false);
    expect(canSubmitExpenses("APPROVER")).toBe(true);
    expect(canDecideExpenses("APPROVER")).toBe(true);
  });

  it("limits employees to submissions and viewers to read-only access", () => {
    expect(canSubmitExpenses("EMPLOYEE")).toBe(true);
    expect(canManageDepartments("EMPLOYEE")).toBe(false);
    expect(canManageMembers("EMPLOYEE")).toBe(false);
    expect(canDecideExpenses("EMPLOYEE")).toBe(false);
    expect(canSubmitExpenses("VIEWER")).toBe(false);
    expect(canDecideExpenses("VIEWER")).toBe(false);
  });

  it("denies unknown or missing roles by default", () => {
    expect(canManageDepartments("UNKNOWN")).toBe(false);
    expect(canManageMembers("UNKNOWN")).toBe(false);
    expect(canSubmitExpenses(undefined)).toBe(false);
    expect(canDecideExpenses(null)).toBe(false);
  });
});
