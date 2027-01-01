import { db } from "@/lib/prisma";
import { AppError } from "@/lib/errors";

const RESOURCE_TYPES = [
  "expense",
  "receipt",
  "budget",
  "project_budget",
  "vendor",
  "integration",
  "organization_settings",
  "approval_assignment",
  "membership",
];

function parseCursor(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    const createdAt = new Date(parsed.createdAt);
    if (!parsed.id || typeof parsed.id !== "string" || parsed.id.length > 128 ||
      Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== parsed.createdAt) {
      throw new Error("invalid cursor");
    }
    return { id: parsed.id, createdAt };
  } catch {
    throw new AppError("The activity cursor is invalid.", "INVALID_CURSOR", 400);
  }
}

function cursorWhere(cursor) {
  if (!cursor) return {};
  return {
    OR: [
      { createdAt: { lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ],
  };
}

function encodeCursor(item) {
  return Buffer.from(JSON.stringify({
    id: item.id,
    createdAt: item.createdAt.toISOString(),
  })).toString("base64url");
}

export async function getCorporateActivityFeed({ organizationId, limit = 50, cursor: rawCursor, resourceType }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new AppError("Activity page size must be between 1 and 100.", "INVALID_PAGE_SIZE", 400);
  }
  if (resourceType && !RESOURCE_TYPES.includes(resourceType)) {
    throw new AppError("The activity resource type is invalid.", "INVALID_RESOURCE_TYPE", 400);
  }
  const cursor = parseCursor(rawCursor);
  const after = cursorWhere(cursor);
  const take = limit + 1;
  const selected = (type) => !resourceType || resourceType === type;

  const [
    submittedExpenses,
    expenseDecisions,
    receiptEvents,
    budgetRevisions,
    projectBudgetRevisions,
    vendorEvents,
    integrationEvents,
    settingsEvents,
    approvalAssignments,
    membershipEvents,
  ] = await Promise.all([
    selected("expense") ? db.expense.findMany({
      where: { organizationId, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      select: {
        id: true, merchant: true, employeeId: true, amountMinor: true,
        currency: true, category: true, createdAt: true,
      },
    }) : [],
    selected("expense") ? db.expenseEvent.findMany({
      where: { expense: { organizationId }, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      include: { expense: { select: { id: true, merchant: true, amountMinor: true, currency: true } } },
    }) : [],
    selected("receipt") ? db.corporateExpenseReceiptEvent.findMany({
      where: { organizationId, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      select: {
        id: true, expenseId: true, actorId: true, action: true, fileName: true,
        contentType: true, sizeBytes: true, sha256: true, storageProvider: true,
        createdAt: true, expense: { select: { id: true, merchant: true } },
      },
    }) : [],
    selected("budget") ? db.budgetRevision.findMany({
      where: { budgetPlan: { organizationId }, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      include: { budgetPlan: { select: { id: true, name: true } } },
    }) : [],
    selected("project_budget") ? db.corporateProjectBudgetRevision.findMany({
      where: { budget: { organizationId }, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      include: { budget: { select: { id: true, project: { select: { id: true, name: true } } } } },
    }) : [],
    selected("vendor") ? db.corporateVendorEvent.findMany({
      where: { vendor: { organizationId }, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      include: { vendor: { select: { id: true, name: true, code: true } } },
    }) : [],
    selected("integration") ? db.corporateIntegrationEvent.findMany({
      where: { organizationId, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      include: { integration: { select: { id: true, displayName: true, providerKey: true } } },
    }) : [],
    selected("organization_settings") ? db.corporateOrganizationSettingsEvent.findMany({
      where: { organizationId, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      include: { organization: { select: { id: true, name: true } } },
    }) : [],
    selected("approval_assignment") ? db.corporateApprovalAssignment.findMany({
      where: { organizationId, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      include: {
        expense: { select: { id: true, merchant: true } },
        reviewer: { select: { id: true, name: true } },
      },
    }) : [],
    selected("membership") ? db.corporateMembershipEvent.findMany({
      where: { organizationId, ...after },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      select: {
        id: true, createdAt: true, action: true, actorId: true, targetUserId: true,
        invitationId: true, reason: true, snapshot: true,
      },
    }) : [],
  ]);

  const events = [
    ...submittedExpenses.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "expense", resourceId: item.id,
      resourceName: item.merchant, action: "SUBMITTED", actorId: item.employeeId, reason: null,
      version: 1, snapshot: {
        amountMinor: String(item.amountMinor), currency: item.currency, category: item.category,
      },
    })),
    ...expenseDecisions.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "expense", resourceId: item.expenseId,
      resourceName: item.expense.merchant, action: item.decision.toUpperCase(), actorId: item.actorId,
      reason: item.reason, version: null, snapshot: {
        amountMinor: String(item.expense.amountMinor), currency: item.expense.currency,
      },
    })),
    ...receiptEvents.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "receipt", resourceId: item.expenseId,
      resourceName: `${item.expense.merchant} receipt`, action: item.action, actorId: item.actorId,
      reason: null, version: null, snapshot: {
        fileName: item.fileName, contentType: item.contentType, sizeBytes: item.sizeBytes,
        sha256: item.sha256, storageProvider: item.storageProvider,
      },
    })),
    ...budgetRevisions.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "budget", resourceId: item.budgetPlanId,
      resourceName: item.budgetPlan.name, action: item.action, actorId: item.actorId,
      reason: item.reason, version: item.version, snapshot: item.snapshot,
    })),
    ...projectBudgetRevisions.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "project_budget", resourceId: item.budgetId,
      resourceName: item.budget.project.name, action: item.action, actorId: item.actorId,
      reason: item.reason, version: item.version, snapshot: item.snapshot,
    })),
    ...vendorEvents.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "vendor", resourceId: item.vendorId,
      resourceName: item.vendor.name, action: item.action, actorId: item.actorId,
      reason: item.reason, version: item.version, snapshot: item.snapshot,
    })),
    ...integrationEvents.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "integration", resourceId: item.integrationId,
      resourceName: item.integration.displayName, action: item.action, actorId: item.actorId,
      reason: item.reason, version: item.version, snapshot: item.snapshot,
    })),
    ...settingsEvents.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "organization_settings", resourceId: organizationId,
      resourceName: item.organization.name, action: item.action, actorId: item.actorId,
      reason: item.reason, version: item.version, snapshot: item.snapshot,
    })),
    ...approvalAssignments.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "approval_assignment", resourceId: item.expenseId,
      resourceName: item.expense.merchant, action: item.delegatedFromId ? "DELEGATED" : "ASSIGNED",
      actorId: item.assignedById, reason: item.reason, version: null,
      snapshot: { reviewerId: item.reviewerId, reviewerName: item.reviewer.name, delegatedFromId: item.delegatedFromId },
    })),
    ...membershipEvents.map((item) => ({
      id: item.id, createdAt: item.createdAt, resourceType: "membership",
      resourceId: item.targetUserId || item.invitationId,
      resourceName: item.invitationId ? "Organization invitation" : `Organization member · ${item.snapshot?.role || "member"}`,
      action: item.action, actorId: item.actorId, reason: item.reason, version: null,
      snapshot: { ...item.snapshot, targetUserId: item.targetUserId, invitationId: item.invitationId },
    })),
  ].sort((left, right) =>
    right.createdAt.getTime() - left.createdAt.getTime() || (right.id < left.id ? -1 : right.id > left.id ? 1 : 0)
  );

  const hasMore = events.length > limit;
  const items = events.slice(0, limit);
  const actorIds = [...new Set(items.map((item) => item.actorId).filter(Boolean))];
  const actors = actorIds.length
    ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
    : [];
  const actorNames = new Map(actors.map((actor) => [actor.id, actor.name]));

  return {
    items: items.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
      actor: { id: item.actorId, name: actorNames.get(item.actorId) || null },
    })),
    page: {
      limit,
      hasMore,
      nextCursor: hasMore && items.length ? encodeCursor(items[items.length - 1]) : null,
    },
  };
}
