const STATUS_TRANSITIONS = Object.freeze({
  ACTIVE: ["INACTIVE", "UNDER_REVIEW", "BLOCKED"],
  INACTIVE: ["ACTIVE", "UNDER_REVIEW", "BLOCKED"],
  UNDER_REVIEW: ["ACTIVE", "INACTIVE", "BLOCKED"],
  BLOCKED: ["UNDER_REVIEW", "INACTIVE"],
});

export function isVendorStatusTransitionAllowed(currentStatus, nextStatus) {
  return STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus) ?? false;
}
