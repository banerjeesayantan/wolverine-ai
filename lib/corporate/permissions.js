const ROLE_PERMISSIONS = Object.freeze({
  OWNER: new Set(["manage_departments", "manage_members", "submit_expenses", "decide_expenses"]),
  ADMIN: new Set(["manage_departments", "manage_members", "submit_expenses", "decide_expenses"]),
  FINANCE_MANAGER: new Set(["manage_departments", "submit_expenses", "decide_expenses"]),
  APPROVER: new Set(["submit_expenses", "decide_expenses"]),
  EMPLOYEE: new Set(["submit_expenses"]),
  VIEWER: new Set(),
});

function allows(role, permission) {
  return ROLE_PERMISSIONS[role]?.has(permission) === true;
}

export const canManageDepartments = (role) => allows(role, "manage_departments");
export const canSubmitExpenses = (role) => allows(role, "submit_expenses");
export const canDecideExpenses = (role) => allows(role, "decide_expenses");

export const canManageMembers = (role) => allows(role, "manage_members");
