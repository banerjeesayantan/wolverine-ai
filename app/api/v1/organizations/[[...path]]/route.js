import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/prisma";
import { requireApiUser } from "@/lib/auth/require-api-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { toSafeError, UnauthorizedError } from "@/lib/errors";
import { canManageDepartments, canManageMembers, canSubmitExpenses, canDecideExpenses } from "@/lib/corporate/permissions";
import { sendEmail } from "@/lib/email/send-email";
import { stableJson, budgetAllocationTotal, summarizeBudgetUsage, safeMinorNumber } from "@/lib/corporate/budgets";
import { evaluateExpensePolicy } from "@/lib/corporate/expense-policy";
import { summarizeProjectBudgetUsage } from "@/lib/corporate/project-budgets";
import { validateReceiptUpload } from "@/lib/security/file-validation";
import { putReceiptObject, getReceiptObject, deleteReceiptObject } from "@/lib/corporate/receipt-storage";
import { enqueueCorporateReceiptObjectCleanup } from "@/lib/corporate/receipt-object-cleanup";
import { isVendorStatusTransitionAllowed } from "@/lib/corporate/vendors";
import { addCorporateReportAmount, createCorporateReportTotals } from "@/lib/corporate/reports";
import { getCorporateActivityFeed } from "@/lib/corporate/activity-feed";
import { deliverCorporateNotification } from "@/lib/corporate/notification-delivery";
import { toCsv } from "@/lib/corporate/csv";
import { persistCorporateReportSnapshot } from "@/lib/corporate/report-snapshot-service";
import { createCorporateReportScheduleInput } from "@/lib/corporate/report-schedules";
import { nextCorporateReportRun } from "@/lib/corporate/report-job-processor";
import { buildCorporateFinancialInsights } from "@/lib/corporate/financial-insights";
import { corporateAIActionProposalDto, hashCorporateAIActionPayload, normalizeBudgetAllocationProposal } from "@/lib/corporate/ai-action-proposals";

function corsHeaders(request) {
  const configuredOrigin = process.env.FRONTEND_ORIGIN || (
    process.env.NODE_ENV !== "production" ? "http://localhost:3001" : null
  );
  const requestOrigin = request.headers.get("origin");
  const headers = new Headers({
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  });

  // Never advertise the configured frontend origin to an unrelated caller.
  if (requestOrigin && configuredOrigin && requestOrigin === configuredOrigin) {
    headers.set("Access-Control-Allow-Origin", configuredOrigin);
  }
  return headers;
}
const text = z.string().trim().min(1).max(200);
const minor = z.number().int().positive().max(1e13);
const departmentInput = z.object({ name: text, budgetMinor: minor });
const expenseInput = z.object({
  departmentId: text, projectId: text.nullable().optional(), vendorId: text.nullable().optional(), merchant: text, category: text, businessPurpose: text,
  expenseDate: z.coerce.date(), amountMinor: minor,
});
const invitationInput = z.object({ email: z.string().trim().email().max(320), role: z.enum(["ADMIN", "FINANCE_MANAGER", "APPROVER", "EMPLOYEE", "VIEWER"]) });
const memberRoleInput = z.object({ role: z.enum(["ADMIN", "FINANCE_MANAGER", "APPROVER", "EMPLOYEE", "VIEWER"]) });
const budgetAllocationInput = z.object({ departmentId: text, allocatedMinor: minor });
const budgetPlanInput = z.object({
  name: text,
  fiscalYear: z.number().int().min(2000).max(2200),
  periodStart: z.coerce.date(),
  periodEnd: z.coerce.date(),
  totalMinor: minor,
  allocations: z.array(budgetAllocationInput).max(500),
});
const approvalPolicyInput = z.object({
  expectedVersion: z.number().int().nonnegative(),
  stages: z.array(z.object({
    requiredRole: z.enum(["APPROVER", "FINANCE_MANAGER"]),
    label: z.string().trim().min(1).max(120),
  })).min(1).max(5),
});
const expensePolicyInput = z.object({
  maxExpenseMinor: z.number().int().positive().max(1e13).nullable(),
  allowedCategories: z.array(z.string().trim().min(1).max(80)).max(100),
  expectedVersion: z.number().int().nonnegative(),
});

const vendorCreateInput = z.object({
  code: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(200),
  legalName: z.string().trim().max(200).nullable().optional(),
  category: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(320).nullable().optional(),
  phone: z.string().trim().max(50).nullable().optional(),
  website: z.string().trim().url().max(2048).nullable().optional(),
  paymentTermsDays: z.number().int().min(0).max(365),
  defaultCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
  riskLevel: z.enum(["LOW","MEDIUM","HIGH"]).optional(),
});
const vendorUpdateInput = z.object({
  name: z.string().trim().min(1).max(200), legalName: z.string().trim().max(200).nullable(),
  category: z.string().trim().min(1).max(80), email: z.string().trim().email().max(320).nullable(),
  phone: z.string().trim().max(50).nullable(), website: z.string().trim().url().max(2048).nullable(),
  paymentTermsDays: z.number().int().min(0).max(365), defaultCurrency: z.string().regex(/^[A-Z]{3}$/),
  riskLevel: z.enum(["LOW","MEDIUM","HIGH"]), expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500),
});
const vendorStatusInput = z.object({
  status: z.enum(["ACTIVE","INACTIVE","UNDER_REVIEW","BLOCKED"]),
  expectedVersion: z.number().int().positive(), reason: z.string().trim().min(1).max(500),
});
const integrationRequestInput = z.object({
  providerKey: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{1,79}$/),
  category: z.enum(["ACCOUNTING","ERP","IDENTITY","COMMUNICATION","STORAGE","HR","OTHER"]),
  displayName: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(1).max(500),
});
const integrationCancelInput = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500),
});


const projectInput = z.object({ code: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(200), description: z.string().trim().max(2000).nullable().optional(), departmentId: text, ownerId: text.optional(), startsAt: z.coerce.date().nullable().optional(), endsAt: z.coerce.date().nullable().optional() });
const projectBudgetInput = z.object({ fiscalYear: z.number().int().min(2000).max(2200), periodStart: z.coerce.date(), periodEnd: z.coerce.date(), totalMinor: minor, reason: z.string().trim().min(1).max(500).optional(), expectedVersion: z.number().int().positive().optional() });
const projectRevisionInput = projectBudgetInput.extend({ reason: z.string().trim().min(1).max(500), expectedVersion: z.number().int().positive() });
const projectStatusInput = z.object({ status: z.enum(["PLANNED","ACTIVE","ON_HOLD","COMPLETED","CANCELLED"]), expectedVersion: z.number().int().positive() });
const budgetRevisionInput = budgetPlanInput.extend({
  reason: z.string().trim().min(1).max(500),
  expectedVersion: z.number().int().positive(),
});
const assignmentInput = z.object({ reviewerId: text, reason: z.string().trim().min(1).max(500), idempotencyKey: text.optional() });
const reviewInput = z.object({
  decision: z.enum(["approve", "reject", "request_changes"]),
  reason: z.string().trim().max(500),
  version: z.number().int().optional(),
  expectedVersion: z.number().int().optional(),
  idempotencyKey: text.optional(),
});
const NEXT_STATUS = { approve: "approved", reject: "rejected", request_changes: "flagged" };
const OPEN = ["pending", "in_review", "flagged"];

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const reply = (body, status = 200, request) => Response.json(body, { status, headers: corsHeaders(request) });
const sum = (list, key = "amountMinor") => {
  const total = list.reduce((value, item) => value + BigInt(item[key]), 0n);
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new ApiError(422, "AMOUNT_OUT_OF_RANGE", "The requested aggregate exceeds the supported integer money range.");
  }
  return Number(total);
};
const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const minorDto = (value) => {
  try {
    return safeMinorNumber(value);
  } catch {
    throw new ApiError(422, "AMOUNT_OUT_OF_RANGE", "A budget amount exceeds the safe integer API range.");
  }
};

const parseListCursor = (value) => {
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
    throw new ApiError(400, "INVALID_CURSOR", "The list cursor is invalid.");
  }
};
const listCursorWhere = (cursor) => cursor ? ({
  OR: [
    { createdAt: { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: { lt: cursor.id } },
  ],
}) : {};
const encodeListCursor = (item) => Buffer.from(JSON.stringify({
  id: item.id, createdAt: item.createdAt.toISOString(),
})).toString("base64url");
const parseListLimit = (query, defaultValue = 50) => {
  const raw = query.get("limit");
  const limit = raw === null ? defaultValue : Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (raw !== null && !/^\d+$/.test(raw))) {
    throw new ApiError(400, "INVALID_PAGE_SIZE", "Page size must be an integer between 1 and 100.");
  }
  return limit;
};
function budgetPlanDto(plan) {
  return {
    id: plan.id, organizationId: plan.organizationId, name: plan.name,
    fiscalYear: plan.fiscalYear, periodStart: plan.periodStart, periodEnd: plan.periodEnd,
    currency: plan.currency, totalMinor: minorDto(plan.totalMinor), status: plan.status,
    version: plan.version, createdById: plan.createdById, createdAt: plan.createdAt, updatedAt: plan.updatedAt,
    allocations: plan.allocations.map((a) => ({
      id: a.id, departmentId: a.departmentId, departmentName: a.department?.name,
      allocatedMinor: minorDto(a.allocatedMinor),
    })),
    latestRevision: plan.revisions?.[0] ? {
      version: plan.revisions[0].version, reason: plan.revisions[0].reason,
      actorId: plan.revisions[0].actorId, createdAt: plan.revisions[0].createdAt,
    } : null,
    ...(plan.performance ? { performance: plan.performance } : {}),
  };
}



function corporateVendorDto(vendor) {
  return {
    id: vendor.id, organizationId: vendor.organizationId, code: vendor.code, name: vendor.name,
    legalName: vendor.legalName, category: vendor.category, email: vendor.email, phone: vendor.phone,
    website: vendor.website, paymentTermsDays: vendor.paymentTermsDays,
    defaultCurrency: vendor.defaultCurrency, status: vendor.status, riskLevel: vendor.riskLevel,
    version: vendor.version, createdById: vendor.createdById, updatedById: vendor.updatedById,
    createdAt: vendor.createdAt, updatedAt: vendor.updatedAt,
  };
}

function corporateProjectDto(project) {
  return {
    id: project.id, organizationId: project.organizationId, code: project.code, name: project.name,
    description: project.description, department: { id: project.departmentId, name: project.department?.name || null },
    owner: { id: project.ownerId, name: project.owner?.name || project.owner?.email || null },
    startsAt: project.startsAt, endsAt: project.endsAt, status: project.status,
    createdAt: project.createdAt, updatedAt: project.updatedAt,
    budgets: project.budgets?.map(projectBudgetDto) || [],
  };
}
function projectBudgetDto(budget) {
  return {
    id: budget.id, organizationId: budget.organizationId, projectId: budget.projectId,
    fiscalYear: budget.fiscalYear, periodStart: budget.periodStart, periodEnd: budget.periodEnd,
    currency: budget.currency, totalMinor: minorDto(budget.totalMinor), status: budget.status,
    version: budget.version, createdAt: budget.createdAt, updatedAt: budget.updatedAt,
    latestRevision: budget.revisions?.[0] ? { version: budget.revisions[0].version, action: budget.revisions[0].action, reason: budget.revisions[0].reason, actorId: budget.revisions[0].actorId, createdAt: budget.revisions[0].createdAt } : null,
    ...(budget.performance ? { performance: budget.performance } : {}),
  };
}
async function loadProjectBudgetUsage(budget) {
  const groups = await db.expense.groupBy({
    by: ["status"],
    where: { organizationId: budget.organizationId, projectId: budget.projectId, currency: budget.currency,
      expenseDate: { gte: budget.periodStart, lte: budget.periodEnd },
      status: { in: ["approved", "pending", "in_review", "flagged"] } },
    _sum: { amountMinor: true },
    _count: { id: true },
  });
  const amountFor = (statuses) => groups
    .filter((group) => statuses.includes(group.status))
    .reduce((total, group) => total + (group._sum.amountMinor ?? 0n), 0n);
  const actualMinor = amountFor(["approved"]);
  const committedMinor = amountFor(["pending", "in_review", "flagged"]);
  const totalMinor = BigInt(budget.totalMinor);
  const utilizationTenths = (actualMinor * 1000n + totalMinor / 2n) / totalMinor;
  const expenseCount = groups.reduce((total, group) => total + group._count.id, 0);
  return {
    actualMinor: minorDto(actualMinor),
    committedMinor: minorDto(committedMinor),
    remainingMinor: minorDto(totalMinor - actualMinor - committedMinor),
    utilizationPercent: Number(utilizationTenths) / 10,
    expenseCount,
  };
}

async function loadBudgetUsage(plan) {
  const groups = await db.expense.groupBy({
    by: ["departmentId", "status"],
    where: {
      organizationId: plan.organizationId,
      currency: plan.currency,
      expenseDate: { gte: plan.periodStart, lte: plan.periodEnd },
      status: { in: ["approved", "pending", "in_review", "flagged"] },
    },
    _sum: { amountMinor: true },
  });
  const aggregatedExpenses = groups.map((group) => ({
    departmentId: group.departmentId,
    amountMinor: group._sum.amountMinor ?? 0n,
    status: group.status,
  }));
  const usage = summarizeBudgetUsage(plan.allocations, aggregatedExpenses);
  const allocatedMinor = plan.allocations.reduce((total, allocation) => total + BigInt(allocation.allocatedMinor), 0n);
  return {
    actualMinor: minorDto(usage.actualMinor),
    committedMinor: minorDto(usage.committedMinor),
    remainingMinor: minorDto(BigInt(plan.totalMinor) - usage.actualMinor - usage.committedMinor),
    unallocatedActualMinor: minorDto(usage.unallocatedActualMinor),
    unallocatedCommittedMinor: minorDto(usage.unallocatedCommittedMinor),
    allocationCoverageMinor: minorDto(BigInt(plan.totalMinor) - allocatedMinor),
    utilizationPercent: pct(minorDto(usage.actualMinor), minorDto(plan.totalMinor)),
    departments: usage.departments.map((department) => ({
      departmentId: department.departmentId,
      allocatedMinor: minorDto(department.allocatedMinor),
      actualMinor: minorDto(department.actualMinor),
      committedMinor: minorDto(department.committedMinor),
      remainingMinor: minorDto(department.remainingMinor),
    })),
  };
}

function expenseDto(e) {
  const { idempotencyKey, department, employee, events, approvalAssignments, approvalSteps, vendor, ...rest } = e;
  return {
    ...rest,
    employeeId: e.employeeId,
    vendor: vendor ? { id: vendor.id, code: vendor.code, name: vendor.name, status: vendor.status } : null,
    approvalStages: (approvalSteps || []).map((step) => ({ sequence: step.sequence, label: step.label, requiredRole: step.requiredRole, status: step.status, decision: step.decision, reason: step.reason, decidedById: step.decidedById, decidedAt: step.decidedAt })),
    amountMinor: minorDto(e.amountMinor),
    receipt: e.receipt ? { state: "available", fileId: e.receipt.id, fileName: e.receipt.fileName, contentType: e.receipt.contentType, sizeBytes: e.receipt.sizeBytes, uploadedAt: e.receipt.createdAt } : { state: "missing", fileId: null, fileName: null, contentType: null, sizeBytes: null },
    policyVersion: e.policyVersion ?? 0,
    policyFlags: Array.isArray(e.policyFlags) ? e.policyFlags : [],
  };
}

function approvalDto(e) {
  return {
    id: e.id, organizationId: e.organizationId, type: "expense", title: e.merchant,
    requester: { userId: e.employeeId, displayName: e.employee?.name || e.employee?.email || "Workspace member" },
    departmentId: e.departmentId, departmentName: e.department.name,
    vendor: e.vendor ? { id: e.vendor.id, code: e.vendor.code, name: e.vendor.name, status: e.vendor.status } : null,
    assignedReviewer: (() => { const active = e.approvalAssignments?.find((a) => a.status === "ACTIVE"); return active ? { userId: active.reviewerId, name: active.reviewer?.name || active.reviewer?.email || "Workspace reviewer", assignedAt: active.createdAt } : null; })(),
    approvalStages: (e.approvalSteps || []).map((step) => ({ sequence: step.sequence, label: step.label, requiredRole: step.requiredRole, status: step.status, decision: step.decision, reason: step.reason, decidedById: step.decidedById, decidedAt: step.decidedAt })),
    amount: { amountMinor: minorDto(e.amountMinor), currency: e.currency },
    businessPurpose: e.businessPurpose, submittedAt: e.createdAt,
    status: e.status === "flagged" ? "changes_requested" : e.status === "in_review" ? "pending" : e.status,
    priority: Array.isArray(e.policyFlags) && e.policyFlags.some((flag) => flag.severity === "warning") ? "high" : "normal",
    flags: Array.isArray(e.policyFlags) ? e.policyFlags : [], checklist: [],
    relatedResource: { type: "expense", id: e.id },
    version: e.version, createdAt: e.createdAt, updatedAt: e.updatedAt,
  };
}

async function review(request, user, organizationId, expenseId, role) {
  const body = reviewInput.parse(await request.json());
  const rawKey = body.idempotencyKey || request.headers.get("idempotency-key");
  const key = rawKey ? text.parse(rawKey) : null;
  const version = body.expectedVersion ?? body.version;
  if (!key || version === undefined) throw new ApiError(400, "INVALID_DECISION", "Version and idempotency key are required.");
  const where = { id: expenseId, organizationId };
  const include = { department: true, employee: true, vendor: { select: { id: true, code: true, name: true, status: true } }, approvalAssignments: { where: { status: "ACTIVE" }, include: { reviewer: { select: { id: true, name: true, email: true } } } }, approvalSteps: { orderBy: { sequence: "asc" } } };
  return db.$transaction(async (tx) => {
    // Serialize decisions with reviewer assignment/delegation for this expense.
    // The version-guarded update below remains the final optimistic concurrency
    // check; this lock also makes same-key retries observe the committed event.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${expenseId}))`;
    const currentExpense = await tx.expense.findFirst({ where });
    if (!currentExpense) throw new ApiError(404, "NOT_FOUND", "Expense not found.");
    if (currentExpense.employeeId === user.id) throw new ApiError(403, "SELF_REVIEW_NOT_ALLOWED", "An expense submitter cannot approve or reject their own expense.");
    let event = await tx.expenseEvent.findUnique({ where: { expenseId_idempotencyKey: { expenseId, idempotencyKey: key } } });
    if (event && (event.decision !== body.decision || event.reason !== body.reason)) {
      throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different decision.");
    }
    if (!event) {
      const assignment = await tx.corporateApprovalAssignment.findFirst({ where: { expenseId, organizationId, status: "ACTIVE" } });
      if (assignment && assignment.reviewerId !== user.id) throw new ApiError(403, "NOT_ASSIGNED_REVIEWER", "Only the currently assigned reviewer may decide this expense. Ask an organization administrator to reassign it.");
      const activeStep = await tx.corporateExpenseApprovalStep.findFirst({
        where: { expenseId, organizationId, status: "PENDING" },
        orderBy: { sequence: "asc" },
      });
      if (activeStep) {
        const elevated = ["OWNER", "ADMIN"].includes(role);
        const roleMatches = role === activeStep.requiredRole || elevated ||
          (activeStep.requiredRole === "APPROVER" && role === "FINANCE_MANAGER");
        if (!roleMatches) throw new ApiError(403, "APPROVAL_STAGE_ROLE_REQUIRED", "Your organization role cannot decide the current approval stage.");
        const priorDecision = await tx.corporateExpenseApprovalStep.findFirst({ where: { expenseId, organizationId, status: "APPROVED", decidedById: user.id, sequence: { lt: activeStep.sequence } }, select: { id: true } });
        if (priorDecision) throw new ApiError(403, "SEPARATION_OF_DUTIES", "A reviewer cannot approve more than one stage of the same expense.");
        if (body.decision === "approve") {
          await tx.corporateExpenseApprovalStep.update({
            where: { id: activeStep.id },
            data: { status: "APPROVED", decidedById: user.id, decision: body.decision, reason: body.reason, decidedAt: new Date() },
          });
        } else {
          await tx.corporateExpenseApprovalStep.update({
            where: { id: activeStep.id },
            data: { status: body.decision === "reject" ? "REJECTED" : "CHANGES_REQUESTED", decidedById: user.id, decision: body.decision, reason: body.reason, decidedAt: new Date() },
          });
        }
      }
      const nextPendingStep = activeStep && body.decision === "approve"
        ? await tx.corporateExpenseApprovalStep.findFirst({
            where: { expenseId, organizationId, status: "PENDING", sequence: { gt: activeStep.sequence } },
            orderBy: { sequence: "asc" },
          })
        : null;
      const resultingStatus = body.decision === "approve"
        ? (activeStep && nextPendingStep ? "in_review" : "approved")
        : NEXT_STATUS[body.decision];
      const { count } = await tx.expense.updateMany({
        where: { ...where, version, status: { in: OPEN } },
        data: { status: resultingStatus, version: { increment: 1 } },
      });
      if (!count) throw new ApiError(409, "VERSION_CONFLICT", "This record changed. Refresh and try again.");
      event = await tx.expenseEvent.create({ data: { expenseId, actorId: user.id, decision: body.decision, reason: body.reason, idempotencyKey: key } });
      if (assignment) await tx.corporateApprovalAssignment.update({ where: { id: assignment.id }, data: { status: "COMPLETED" } });
    }
    const expense = await tx.expense.findFirst({ where, include });

    // Persist both the in-app notification and its email outbox record inside
    // the same transaction as the expense decision and immutable event.
    if (expense.employeeId !== user.id) {
      await enqueueCorporateNotification(tx, {
        organizationId,
        recipientId: expense.employeeId,
        actorId: user.id,
        type: "expense_decision",
        title: "Your expense has been updated",
        body: `Your expense for ${expense.merchant} was ${event.decision.replaceAll("_", " ")}.`,
        resourceType: "expense",
        resourceId: expense.id,
        dedupeKey: `decision:${event.id}`,
      });
    }
    if (expense.status === "in_review") {
      const nextStage = expense.approvalSteps.find((step) => step.status === "PENDING");
      if (nextStage) {
        const previouslyApprovedBy = expense.approvalSteps
          .filter((step) => step.status === "APPROVED" && step.decidedById)
          .map((step) => step.decidedById);
        const eligibleRoles = nextStage.requiredRole === "APPROVER"
          ? ["APPROVER", "FINANCE_MANAGER", "OWNER", "ADMIN"]
          : ["FINANCE_MANAGER", "OWNER", "ADMIN"];
        const recipients = await tx.organizationMember.findMany({
          where: {
            organizationId,
            status: "ACTIVE",
            role: { in: eligibleRoles },
            userId: { notIn: [expense.employeeId, ...previouslyApprovedBy] },
          },
          select: { userId: true },
          take: 100,
        });
        await Promise.all(recipients.map((recipient) => enqueueCorporateNotification(tx, {
          organizationId,
          recipientId: recipient.userId,
          recipientIsActive: true,
          actorId: user.id,
          type: "approval_stage_ready",
          title: "Expense approval stage ready",
          body: `Expense ${expense.merchant} is awaiting ${nextStage.label} review.`,
          resourceType: "expense",
          resourceId: expense.id,
          dedupeKey: `approval-stage:${expense.id}:${nextStage.sequence}:${recipient.userId}`,
        })));
      }
    }
    return { expense, event };
  });
}


async function enqueueCorporateNotification(tx, {
  organizationId, recipientId, actorId, type, title, body, resourceType, resourceId, dedupeKey,
  recipientIsActive = false,
}) {
  if (!recipientIsActive) {
    const membership = await tx.organizationMember.findFirst({
      where: { organizationId, userId: recipientId, status: "ACTIVE" },
      select: { userId: true },
    });
    if (!membership) return null;
  }
  const notification = await tx.corporateNotification.upsert({
    where: { organizationId_recipientId_dedupeKey: { organizationId, recipientId, dedupeKey } },
    update: {},
    create: { organizationId, recipientId, actorId, type, title, body, resourceType, resourceId, dedupeKey },
    select: { id: true, emailStatus: true },
  });
  if (notification.emailStatus !== "SENT") {
    await tx.corporateNotificationOutbox.upsert({
      where: { notificationId: notification.id },
      update: {},
      create: { notificationId: notification.id },
    });
  }
  return notification;
}

async function route(request, path) {
  const { user, clerkUserId } = await requireApiUser(request);
  const write = request.method === "POST";
  if (write) await enforceRateLimit(clerkUserId);

  const [organizationId, resource, id, action] = path;

  // Invitation acceptance is authenticated and email-bound; the raw token is never stored.
  if (organizationId === "invitations" && resource === "accept" && !id && write) {
    const { token } = z.object({ token: z.string().min(40).max(64) }).parse(await request.json());
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const now = new Date();
    const accepted = await db.$transaction(async (tx) => {
      const invitation = await tx.organizationInvitation.findUnique({
        where: { tokenHash },
        include: { organization: true },
      });
      if (!invitation || invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt <= now) {
        throw new ApiError(410, "INVITATION_INVALID", "This invitation is no longer valid.");
      }
      if (invitation.email.toLowerCase() !== user.email.toLowerCase()) {
        throw new ApiError(403, "INVITATION_EMAIL_MISMATCH", "Sign in with the email address this invitation was sent to.");
      }
      const claimed = await tx.organizationInvitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (claimed.count !== 1) throw new ApiError(409, "INVITATION_ALREADY_USED", "This invitation has already been used.");
      const previousMembership = await tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: invitation.organizationId, userId: user.id } },
      });
      const membership = await tx.organizationMember.upsert({
        where: { organizationId_userId: { organizationId: invitation.organizationId, userId: user.id } },
        update: { role: invitation.role, status: "ACTIVE", joinedAt: now },
        create: { organizationId: invitation.organizationId, userId: user.id, role: invitation.role, status: "ACTIVE", joinedAt: now },
      });
      await tx.corporateMembershipEvent.create({
        data: {
          organizationId: invitation.organizationId, actorId: user.id, targetUserId: user.id,
          invitationId: invitation.id, action: "ACCEPTED",
          snapshot: {
            role: membership.role,
            previousStatus: previousMembership?.status ?? null,
            previousRole: previousMembership?.role ?? null,
          },
          createdAt: now,
        },
      });
      return { organization: invitation.organization, membership };
    });
    return { data: { organizationId: accepted.organization.id, organizationName: accepted.organization.name, role: accepted.membership.role } };
  }

  // Workspace creation happens only when the signed-in user explicitly discovers workspaces.
  // It is not run for invite acceptance or for requests to another organization's resources.
  if (!organizationId) {
    if (request.method !== "GET") throw new ApiError(404, "NOT_FOUND", "Unknown endpoint.");
    const legacyOrganization = await db.organization.upsert({
      where: { ownerId: user.id },
      update: {},
      create: { ownerId: user.id, name: `${user.name || "My"} workspace`, currency: user.baseCurrency },
    });
    await db.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: legacyOrganization.id, userId: user.id } },
      update: {},
      create: { organizationId: legacyOrganization.id, userId: user.id, role: "OWNER", status: "ACTIVE" },
    });
    const memberships = await db.organizationMember.findMany({
      where: { userId: user.id, status: "ACTIVE" },
      include: { organization: true },
      orderBy: { createdAt: "asc" }, take: 100,
    });
    return { data: memberships.map(({ organization: org, role }) => ({ id: org.id, name: org.name, currency: org.currency, role })) };
  }

  const membership = await db.organizationMember.findFirst({
    where: { organizationId, userId: user.id, status: "ACTIVE" },
    include: { organization: true },
  });
  if (!membership) throw new ApiError(403, "FORBIDDEN", "You do not have access to this organization.");
  const organization = membership.organization;
  const role = membership.role;

  const where = { organizationId };
  const currency = organization.currency;
  const query = new URL(request.url).searchParams;
  // AI proposals are never executable by the proposer. A separate finance
  // administrator must approve, and approval atomically applies the exact
  // versioned budget allocation snapshot captured by the proposal.
  if (resource === "ai-actions" && !write) {
    const privileged = canManageDepartments(role) || canDecideExpenses(role);
    if (!privileged && !id) {
      const own = await db.corporateAIActionProposal.findMany({
        where: { organizationId, proposedById: user.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
      });
      return { data: own.map(corporateAIActionProposalDto), meta: { limit: 50 } };
    }
    if (id) {
      const proposal = await db.corporateAIActionProposal.findFirst({
        where: { id, organizationId, ...(!privileged ? { proposedById: user.id } : {}) },
      });
      if (!proposal) throw new ApiError(404, "NOT_FOUND", "AI action proposal not found.");
      return { data: corporateAIActionProposalDto(proposal) };
    }
    if (!privileged) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot view other AI action proposals.");
    const limitRaw = query.get("limit");
    const limit = limitRaw === null ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiError(400, "INVALID_PAGE_SIZE", "Page size must be between 1 and 100.");
    const proposals = await db.corporateAIActionProposal.findMany({
      where: { organizationId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit,
    });
    return { data: proposals.map(corporateAIActionProposalDto), meta: { limit } };
  }

  if (write && resource === "ai-actions" && !id) {
    if (!canSubmitExpenses(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot propose corporate AI actions.");
    const rawKey = request.headers.get("idempotency-key");
    if (!rawKey) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "An Idempotency-Key header is required.");
    const idempotencyKey = text.parse(rawKey);
    const body = z.object({
      actionType: z.literal("BUDGET_ALLOCATION_ADJUSTMENT"),
      budgetPlanId: text,
      expectedVersion: z.number().int().positive(),
      allocations: z.array(z.object({ departmentId: text, allocatedMinor: minor }).strict()).max(500),
      reason: z.string().trim().min(1).max(500),
    }).strict().parse(await request.json());
    const allocations = normalizeBudgetAllocationProposal({ allocations: body.allocations });
    const payload = { allocations };
    const payloadHash = hashCorporateAIActionPayload({ actionType: body.actionType, budgetPlanId: body.budgetPlanId, expectedVersion: body.expectedVersion, payload, reason: body.reason });
    const budget = await db.budgetPlan.findFirst({
      where: { id: body.budgetPlanId, organizationId },
      select: { id: true, version: true, totalMinor: true, status: true, currency: true },
    });
    if (!budget) throw new ApiError(404, "NOT_FOUND", "Budget plan not found in this organization.");
    if (budget.status === "CLOSED") throw new ApiError(409, "BUDGET_CLOSED", "Closed budgets cannot receive AI proposals.");
    if (budget.version !== body.expectedVersion) throw new ApiError(409, "VERSION_CONFLICT", "Budget changed. Refresh before creating an AI proposal.");
    const departmentIds = allocations.map((item) => item.departmentId);
    const ownedDepartments = departmentIds.length
      ? await db.department.count({ where: { organizationId, id: { in: departmentIds } } })
      : 0;
    if (ownedDepartments !== departmentIds.length) throw new ApiError(404, "DEPARTMENT_NOT_FOUND", "One or more proposed departments do not belong to this organization.");
    const proposedTotal = allocations.reduce((total, item) => total + BigInt(item.allocatedMinor), 0n);
    if (proposedTotal > budget.totalMinor) throw new ApiError(400, "ALLOCATIONS_EXCEED_TOTAL", "Proposed department allocations cannot exceed the budget total.");
    const proposal = await db.corporateAIActionProposal.upsert({
      where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
      update: {},
      create: {
        organizationId, actionType: body.actionType, targetId: budget.id,
        expectedVersion: body.expectedVersion, payload, payloadHash, reason: body.reason,
        idempotencyKey, proposedById: user.id,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    if (proposal.payloadHash !== payloadHash || proposal.targetId !== budget.id || proposal.reason !== body.reason
      || proposal.expectedVersion !== body.expectedVersion || proposal.actionType !== body.actionType || proposal.proposedById !== user.id) {
      throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different AI action.");
    }
    return { data: corporateAIActionProposalDto(proposal) };
  }

  if (write && resource === "ai-actions" && id && (action === "approve" || action === "reject")) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Only organization finance administrators can decide AI action proposals.");
    const body = z.object({ reason: z.string().trim().min(1).max(500) }).strict().parse(await request.json());
    const result = await db.$transaction(async (tx) => {
      const proposal = await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } });
      if (!proposal) throw new ApiError(404, "NOT_FOUND", "AI action proposal not found.");
      if (proposal.status === "EXECUTED" || proposal.status === "REJECTED" || proposal.status === "EXPIRED" || proposal.status === "STALE") {
        const sameDecision = (action === "approve" && proposal.status === "EXECUTED")
          || (action === "reject" && proposal.status === "REJECTED");
        if (!sameDecision) {
          throw new ApiError(409, "PROPOSAL_ALREADY_TERMINAL", "This AI action proposal has already reached a different terminal outcome.");
        }
        return { proposal, terminal: true };
      }
      if (proposal.proposedById === user.id) throw new ApiError(403, "SELF_APPROVAL_NOT_ALLOWED", "The person who proposed an AI action cannot approve or reject it.");
      if (proposal.expiresAt <= new Date()) {
        const expired = await tx.corporateAIActionProposal.updateMany({
          where: { id, organizationId, status: "PENDING" }, data: { status: "EXPIRED", decidedById: user.id, decisionReason: "Proposal expired before decision." },
        });
        const current = await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } });
        return { proposal: current, terminal: true, expired: expired.count === 1 };
      }
      if (proposal.status !== "PENDING") throw new ApiError(409, "PROPOSAL_NOT_PENDING", "Only pending AI action proposals can be decided.");
      if (action === "reject") {
        const changed = await tx.corporateAIActionProposal.updateMany({
          where: { id, organizationId, status: "PENDING" },
          data: { status: "REJECTED", decidedById: user.id, decisionReason: body.reason },
        });
        if (changed.count !== 1) throw new ApiError(409, "PROPOSAL_ALREADY_DECIDED", "This proposal was already decided.");
        return { proposal: await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } }), terminal: true };
      }

      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
      const lockedProposal = await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } });
      if (!lockedProposal) throw new ApiError(404, "NOT_FOUND", "AI action proposal not found.");
      if (lockedProposal.status !== "PENDING") {
        const sameDecision = (action === "approve" && lockedProposal.status === "EXECUTED")
          || (action === "reject" && lockedProposal.status === "REJECTED");
        if (!sameDecision) {
          throw new ApiError(409, "PROPOSAL_ALREADY_TERMINAL", "This AI action proposal has already reached a different terminal outcome.");
        }
        return { proposal: lockedProposal, terminal: true };
      }
      if (lockedProposal.expiresAt <= new Date()) {
        await tx.corporateAIActionProposal.updateMany({
          where: { id, organizationId, status: "PENDING" },
          data: { status: "EXPIRED", decidedById: user.id, decisionReason: "Proposal expired before execution." },
        });
        return { proposal: await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } }), terminal: true, expired: true };
      }
      const verifiedPayloadHash = hashCorporateAIActionPayload({
        actionType: lockedProposal.actionType,
        budgetPlanId: lockedProposal.targetId,
        expectedVersion: lockedProposal.expectedVersion,
        payload: lockedProposal.payload,
        reason: lockedProposal.reason,
      });
      if (verifiedPayloadHash !== lockedProposal.payloadHash) {
        throw new ApiError(409, "PROPOSAL_INTEGRITY_FAILED", "The stored AI action proposal failed its integrity check.");
      }
      const budget = await tx.budgetPlan.findFirst({
        where: { id: lockedProposal.targetId, organizationId },
        include: { allocations: true },
      });
      if (!budget || budget.version !== lockedProposal.expectedVersion || budget.status === "CLOSED") {
        await tx.corporateAIActionProposal.updateMany({
          where: { id, organizationId, status: "PENDING" },
          data: { status: "STALE", decidedById: user.id, decisionReason: "Target budget changed or is no longer editable." },
        });
        return { proposal: await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } }), terminal: true, stale: true };
      }
      const allocations = normalizeBudgetAllocationProposal(lockedProposal.payload);
      const departmentIds = allocations.map((item) => item.departmentId);
      const ownedDepartments = departmentIds.length
        ? await tx.department.count({ where: { organizationId, id: { in: departmentIds } } })
        : 0;
      if (ownedDepartments !== departmentIds.length) {
        await tx.corporateAIActionProposal.updateMany({
          where: { id, organizationId, status: "PENDING" },
          data: { status: "STALE", decidedById: user.id, decisionReason: "A proposed department is no longer in this organization." },
        });
        return { proposal: await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } }), terminal: true, stale: true };
      }
      const allocatedTotal = allocations.reduce((total, item) => total + BigInt(item.allocatedMinor), 0n);
      if (allocatedTotal > budget.totalMinor) throw new ApiError(409, "ALLOCATIONS_EXCEED_TOTAL", "Proposed allocations now exceed the current budget total.");
      const nextVersion = budget.version + 1;
      const updated = await tx.budgetPlan.updateMany({
        where: { id: budget.id, organizationId, version: lockedProposal.expectedVersion, status: { in: ["DRAFT", "ACTIVE"] } },
        data: { version: { increment: 1 } },
      });
      if (!updated.count) {
        await tx.corporateAIActionProposal.updateMany({
          where: { id, organizationId, status: "PENDING" },
          data: { status: "STALE", decidedById: user.id, decisionReason: "Target budget changed during approval." },
        });
        return { proposal: await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } }), terminal: true, stale: true };
      }
      await tx.budgetPlanAllocation.deleteMany({ where: { budgetPlanId: budget.id } });
      if (allocations.length) await tx.budgetPlanAllocation.createMany({
        data: allocations.map((item) => ({ budgetPlanId: budget.id, departmentId: item.departmentId, allocatedMinor: BigInt(item.allocatedMinor) })),
      });
      const snapshot = {
        name: budget.name, fiscalYear: budget.fiscalYear,
        periodStart: budget.periodStart.toISOString(), periodEnd: budget.periodEnd.toISOString(),
        currency: budget.currency, totalMinor: minorDto(budget.totalMinor), status: budget.status, allocations,
      };
      await tx.budgetRevision.create({
        data: {
          budgetPlanId: budget.id, version: nextVersion, totalMinor: budget.totalMinor,
          allocations, snapshot, action: "AI_APPROVED_ALLOCATION_ADJUSTMENT",
          reason: lockedProposal.reason, actorId: user.id, idempotencyKey: `ai-action:${lockedProposal.id}`,
        },
      });
      const changedProposal = await tx.corporateAIActionProposal.updateMany({
        where: { id, organizationId, status: "PENDING" },
        data: { status: "EXECUTED", decidedById: user.id, decisionReason: body.reason, executedAt: new Date() },
      });
      if (changedProposal.count !== 1) throw new ApiError(409, "PROPOSAL_ALREADY_DECIDED", "This proposal was already decided.");
      return { proposal: await tx.corporateAIActionProposal.findFirst({ where: { id, organizationId } }), terminal: true };
    });
    return { data: corporateAIActionProposalDto(result.proposal), stale: Boolean(result.stale) };
  }

  const q = query.get("q")?.toLowerCase();
  const status = query.get("status");

  if (resource === "activity" && !write) {
    if (!canManageDepartments(role)) {
      throw new ApiError(403, "FORBIDDEN", "Your organization role cannot view the audit activity feed.");
    }
    const rawLimit = query.get("limit");
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    const feed = await getCorporateActivityFeed({
      organizationId,
      limit,
      cursor: query.get("cursor"),
      resourceType: query.get("resourceType") || undefined,
    });
    return { data: feed.items, page: feed.page };
  }

  if (resource === "reports" && id === "expenses" && action === "export.csv" && !write) {
    if (!["OWNER", "ADMIN", "FINANCE_MANAGER"].includes(role)) {
      throw new ApiError(403, "FORBIDDEN", "Only organization finance administrators can export expense data.");
    }
    const from = query.get("from");
    const to = query.get("to");
    const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "") && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
    if (!validDate(from) || !validDate(to)) {
      throw new ApiError(400, "INVALID_REPORT_PERIOD", "Provide from and to as valid YYYY-MM-DD calendar dates.");
    }
    const periodStart = new Date(`${from}T00:00:00.000Z`);
    const periodEndExclusive = new Date(Date.parse(`${to}T00:00:00.000Z`) + 86400000);
    if (periodEndExclusive <= periodStart) {
      throw new ApiError(400, "INVALID_REPORT_PERIOD", "The report end date must not precede its start date.");
    }
    if (periodEndExclusive.getTime() - periodStart.getTime() > 366 * 2 * 86400000) {
      throw new ApiError(400, "REPORT_PERIOD_TOO_LARGE", "Report periods are limited to 24 months.");
    }
    const expenses = await db.expense.findMany({
      where: { organizationId, currency, expenseDate: { gte: periodStart, lt: periodEndExclusive } },
      orderBy: [{ expenseDate: "desc" }, { id: "desc" }],
      take: 10001,
      select: {
        id: true, expenseDate: true, merchant: true, category: true, amountMinor: true,
        currency: true, status: true, businessPurpose: true,
        department: { select: { name: true } },
        employee: { select: { email: true } },
        project: { select: { code: true, name: true } },
        vendor: { select: { code: true, name: true } },
      },
    });
    if (expenses.length > 10000) {
      throw new ApiError(413, "EXPORT_TOO_LARGE", "This export exceeds 10,000 expenses. Narrow the date range and try again.");
    }
    const csv = toCsv([
      ["expense_id", "expense_date_utc", "merchant", "category", "amount_minor", "currency", "status", "department", "project_code", "project_name", "vendor_code", "vendor_name", "submitter_email", "business_purpose"],
      ...expenses.map((expense) => [
        expense.id, expense.expenseDate.toISOString().slice(0, 10), expense.merchant, expense.category,
        expense.amountMinor.toString(), expense.currency, expense.status, expense.department?.name || "",
        expense.project?.code || "", expense.project?.name || "", expense.vendor?.code || "",
        expense.vendor?.name || "", expense.employee?.email || "", expense.businessPurpose,
      ]),
    ]);
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="wolverine-expenses-${from}-to-${to}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (resource === "reports" && id === "schedules" && !write) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot view report schedules.");
    const schedules = await db.corporateReportSchedule.findMany({
      where: { organizationId }, orderBy: [{ nextRunAt: "asc" }, { id: "asc" }], take: 100,
      select: { id: true, organizationId: true, reportKey: true, frequency: true, timezone: true, hour: true, minute: true, weekday: true, dayOfMonth: true, nextRunAt: true, lastRunAt: true, enabled: true, version: true, createdAt: true, updatedAt: true },
    });
    return { data: schedules };
  }
  if (resource === "reports" && id === "schedules" && write && !action) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage report schedules.");
    const body = z.object({
      reportKey: z.enum(["overview", "department-spend", "project-spend", "vendor-spend", "category-spend"]),
      frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
      timezone: z.string().trim().min(1).max(64),
      hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59),
      weekday: z.number().int().min(0).max(6).nullable().optional(),
      dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
      idempotencyKey: z.string().trim().min(1).max(200),
    }).strict().parse(await request.json());
    const input = createCorporateReportScheduleInput({
      ...body, organizationId, nextRunAt: new Date(Date.now() - 1),
      createdById: user.id, updatedById: user.id,
    });
    const nextRunAt = nextCorporateReportRun(input, new Date());
    const schedule = await db.corporateReportSchedule.upsert({
      where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: input.idempotencyKey } },
      update: {},
      create: { ...input, nextRunAt },
      select: { id: true, organizationId: true, reportKey: true, frequency: true, timezone: true, hour: true, minute: true, weekday: true, dayOfMonth: true, nextRunAt: true, enabled: true, version: true, createdAt: true },
    });
    const sameRequest = schedule.reportKey === input.reportKey && schedule.frequency === input.frequency
      && schedule.timezone === input.timezone && schedule.hour === input.hour && schedule.minute === input.minute
      && schedule.weekday === input.weekday && schedule.dayOfMonth === input.dayOfMonth;
    if (!sameRequest) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different report schedule.");
    return { data: schedule };
  }
  if (resource === "reports" && id === "schedules" && action && write) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage report schedules.");
    const body = z.object({ enabled: z.boolean(), expectedVersion: z.number().int().positive() }).strict().parse(await request.json());
    const updated = await db.corporateReportSchedule.updateMany({
      where: { id: action, organizationId, version: body.expectedVersion },
      data: { enabled: body.enabled, version: { increment: 1 }, updatedById: user.id },
    });
    if (!updated.count) throw new ApiError(409, "VERSION_CONFLICT", "The report schedule changed or does not exist.");
    return { data: await db.corporateReportSchedule.findFirst({ where: { id: action, organizationId }, select: { id: true, enabled: true, version: true, nextRunAt: true } }) };
  }

  if (resource === "reports" && id === "exports" && !write) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot view report exports.");
    if (action) {
      const job = await db.corporateReportJob.findFirst({
        where: { id: action, organizationId, type: "EXPORT" },
        select: { id: true, status: true, reportKey: true, periodStart: true, periodEnd: true, result: true, resultSha256: true, errorCode: true, attempts: true, createdAt: true, completedAt: true },
      });
      if (!job) throw new ApiError(404, "NOT_FOUND", "Report export job not found.");
      return { data: job };
    }
    const jobs = await db.corporateReportJob.findMany({
      where: { organizationId, type: "EXPORT" }, orderBy: { createdAt: "desc" }, take: 50,
      select: { id: true, status: true, reportKey: true, periodStart: true, periodEnd: true, resultSha256: true, errorCode: true, attempts: true, createdAt: true, completedAt: true },
    });
    return { data: jobs };
  }
  if (resource === "reports" && id === "exports" && write && !action) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot request report exports.");
    const body = z.object({
      reportKey: z.enum(["overview", "department-spend", "project-spend", "vendor-spend", "category-spend"]),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      idempotencyKey: z.string().trim().min(1).max(200),
    }).strict().parse(await request.json());
    const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value)
      && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
      && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
    const periodStart = new Date(`${body.from}T00:00:00.000Z`);
    const periodEnd = new Date(Date.parse(`${body.to}T00:00:00.000Z`) + 86400000);
    if (!validDate(body.from) || !validDate(body.to) || periodEnd <= periodStart || periodEnd.getTime() - periodStart.getTime() > 366 * 2 * 86400000) {
      throw new ApiError(400, "INVALID_REPORT_PERIOD", "Export periods must be valid and no longer than 24 months.");
    }
    const idempotencyKey = `export:${body.idempotencyKey}`;
    const job = await db.corporateReportJob.upsert({
      where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
      update: {},
      create: { organizationId, requestedById: user.id, type: "EXPORT", reportKey: body.reportKey, periodStart, periodEnd, idempotencyKey },
      select: { id: true, status: true, reportKey: true, periodStart: true, periodEnd: true, createdAt: true },
    });
    if (job.reportKey !== body.reportKey || job.periodStart.getTime() !== periodStart.getTime() || job.periodEnd.getTime() !== periodEnd.getTime()) {
      throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different report export.");
    }
    return { data: job };
  }

  if (resource === "reports" && id === "snapshots" && !write) {
    if (action) {
      const snapshot = await db.corporateReportSnapshot.findFirst({
        where: { id: action, organizationId },
        select: { id: true, organizationId: true, reportKey: true, periodStart: true, periodEnd: true, currency: true, payload: true, payloadSha256: true, generatedById: true, generatedAt: true },
      });
      if (!snapshot) throw new ApiError(404, "NOT_FOUND", "Report snapshot not found.");
      return { data: snapshot };
    }
    const rawLimit = query.get("limit");
    const limit = rawLimit === null ? 25 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (rawLimit !== null && !/^\d+$/.test(rawLimit))) {
      throw new ApiError(400, "INVALID_PAGE_SIZE", "Snapshot page size must be between 1 and 100.");
    }
    const reportKey = query.get("reportKey");
    if (reportKey && !["overview", "department-spend", "project-spend", "vendor-spend", "category-spend"].includes(reportKey)) {
      throw new ApiError(400, "INVALID_REPORT_KEY", "The requested report key is not supported.");
    }
    const rawCursor = query.get("cursor");
    let cursor;
    if (rawCursor) {
      try {
        cursor = JSON.parse(Buffer.from(rawCursor, "base64url").toString("utf8"));
        const date = new Date(cursor.createdAt);
        if (!cursor.id || typeof cursor.id !== "string" || Number.isNaN(date.getTime()) || date.toISOString() !== cursor.createdAt) throw new Error("invalid");
      } catch { throw new ApiError(400, "INVALID_CURSOR", "The snapshot cursor is invalid."); }
    }
    const rows = await db.corporateReportSnapshot.findMany({
      where: { organizationId, ...(reportKey ? { reportKey } : {}), ...(cursor ? { OR: [
        { generatedAt: { lt: new Date(cursor.createdAt) } },
        { generatedAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
      ] } : {}) },
      orderBy: [{ generatedAt: "desc" }, { id: "desc" }], take: limit + 1,
      select: { id: true, organizationId: true, reportKey: true, periodStart: true, periodEnd: true, currency: true, payloadSha256: true, generatedById: true, generatedAt: true },
    });
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { data: items, page: { limit, hasMore, nextCursor: hasMore && last ? Buffer.from(JSON.stringify({ id: last.id, createdAt: last.generatedAt.toISOString() })).toString("base64url") : null } };
  }

  if (resource === "reports" && id === "snapshots" && write) {
    if (!["OWNER", "ADMIN", "FINANCE_MANAGER"].includes(role)) {
      throw new ApiError(403, "FORBIDDEN", "Only organization finance administrators can generate report snapshots.");
    }
    const reportKey = action;
    if (!["overview", "department-spend", "project-spend", "vendor-spend", "category-spend"].includes(reportKey)) {
      throw new ApiError(404, "NOT_FOUND", "Unknown snapshot report type.");
    }
    const body = z.object({ from: z.string(), to: z.string() }).strict().parse(await request.json());
    const reportUrl = new URL(request.url);
    reportUrl.pathname = `/api/v1/organizations/${encodeURIComponent(organizationId)}/reports/${reportKey}`;
    reportUrl.search = new URLSearchParams({ from: body.from, to: body.to }).toString();
    const reportRequest = new Request(reportUrl, { method: "GET", headers: request.headers });
    const reportResult = await route(reportRequest, [organizationId, "reports", reportKey]);
    const payload = Array.isArray(reportResult?.data)
      ? { data: reportResult.data, meta: reportResult.meta }
      : reportResult?.data;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new ApiError(500, "REPORT_GENERATION_FAILED", "The report could not be generated.");
    }
    const fromDate = new Date(`${body.from}T00:00:00.000Z`);
    const endExclusive = new Date(Date.parse(`${body.to}T00:00:00.000Z`) + 86400000);
    const snapshot = await persistCorporateReportSnapshot(db, {
      organizationId, reportKey, periodStart: fromDate, periodEnd: endExclusive,
      currency, payload, generatedById: user.id,
    });
    return { data: snapshot };
  }

  if (resource === "reports" && id === "insights" && !write) {
    if (!["OWNER", "ADMIN", "FINANCE_MANAGER"].includes(role)) {
      throw new ApiError(403, "FORBIDDEN", "Only organization finance administrators can view financial insights.");
    }
    const from = query.get("from");
    const to = query.get("to");
    const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "")
      && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
      && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
    if (!validDate(from) || !validDate(to)) {
      throw new ApiError(400, "INVALID_REPORT_PERIOD", "Provide from and to as valid YYYY-MM-DD calendar dates.");
    }
    const periodStart = new Date(`${from}T00:00:00.000Z`);
    const periodEndExclusive = new Date(Date.parse(`${to}T00:00:00.000Z`) + 86400000);
    if (periodEndExclusive <= periodStart) {
      throw new ApiError(400, "INVALID_REPORT_PERIOD", "The report end date must not precede its start date.");
    }
    const duration = periodEndExclusive.getTime() - periodStart.getTime();
    if (duration > 366 * 2 * 86400000) {
      throw new ApiError(400, "REPORT_PERIOD_TOO_LARGE", "Insight periods are limited to 24 months.");
    }
    const previousPeriodStart = new Date(periodStart.getTime() - duration);
    const previousPeriodEndExclusive = periodStart;
    const baseWhere = { organizationId, currency };
    const [currentRows, previousRows] = await Promise.all([
      db.expense.groupBy({
        by: ["category", "status"],
        where: { ...baseWhere, expenseDate: { gte: periodStart, lt: periodEndExclusive } },
        _sum: { amountMinor: true }, _count: { _all: true },
      }),
      db.expense.groupBy({
        by: ["category", "status"],
        where: { ...baseWhere, expenseDate: { gte: previousPeriodStart, lt: previousPeriodEndExclusive } },
        _sum: { amountMinor: true }, _count: { _all: true },
      }),
    ]);
    const currentPeriod = { from, to, startsAt: periodStart.toISOString(), endsAt: new Date(periodEndExclusive.getTime() - 1).toISOString() };
    const previousPeriod = {
      from: previousPeriodStart.toISOString().slice(0, 10),
      to: new Date(previousPeriodEndExclusive.getTime() - 1).toISOString().slice(0, 10),
      startsAt: previousPeriodStart.toISOString(),
      endsAt: new Date(previousPeriodEndExclusive.getTime() - 1).toISOString(),
    };
    const insights = buildCorporateFinancialInsights({ currentRows, previousRows, currency, currentPeriod, previousPeriod });
    return {
      data: insights,
      meta: {
        organizationId, currency, generatedAt: new Date(),
        currentPeriod, previousPeriod,
        methodology: {
          source: "organization-scoped approved corporate expenses",
          comparison: "immediately preceding period of equal duration",
          minimumExpensesPerPeriod: 2,
          materialChangeThresholdPercent: 20,
          maximumInsights: 10,
          currencyConversion: "none",
        },
      },
    };
  }

  if (resource === "reports" && !write) {
    if (!["overview", "department-spend", "project-spend", "vendor-spend", "category-spend"].includes(id)) {
      throw new ApiError(404, "NOT_FOUND", "Unknown report endpoint.");
    }
    const from = query.get("from");
    const to = query.get("to");
    const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "") && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
    if (!validDate(from) || !validDate(to)) {
      throw new ApiError(400, "INVALID_REPORT_PERIOD", "Provide from and to as valid YYYY-MM-DD calendar dates.");
    }
    const periodStart = new Date(`${from}T00:00:00.000Z`);
    const periodEndExclusive = new Date(Date.parse(`${to}T00:00:00.000Z`) + 86400000);
    if (periodEndExclusive <= periodStart) throw new ApiError(400, "INVALID_REPORT_PERIOD", "The report end date must not precede its start date.");
    if (periodEndExclusive.getTime() - periodStart.getTime() > 366 * 2 * 86400000) {
      throw new ApiError(400, "REPORT_PERIOD_TOO_LARGE", "Report periods are limited to 24 months.");
    }
    const reportWhere = {
      organizationId, currency,
      expenseDate: { gte: periodStart, lt: periodEndExclusive },
    };
    const generatedAt = new Date();
    const money = (value) => ({ amountMinor: minorDto(value), currency });
    const statusRows = await db.expense.groupBy({
      by: ["status"], where: reportWhere,
      _sum: { amountMinor: true }, _count: { _all: true },
    });
    const totals = createCorporateReportTotals();
    const counts = { approved: 0, pending: 0, inReview: 0, flagged: 0, rejected: 0, other: 0 };
    for (const row of statusRows) {
      addCorporateReportAmount(totals, row.status, row._sum.amountMinor || 0n);
      if (row.status === "approved") counts.approved += row._count._all;
      else if (row.status === "pending") counts.pending += row._count._all;
      else if (row.status === "in_review") counts.inReview += row._count._all;
      else if (row.status === "flagged") counts.flagged += row._count._all;
      else if (row.status === "rejected") counts.rejected += row._count._all;
      else counts.other += row._count._all;
    }
    const meta = { organizationId, currency, period: { from, to, timezone: "UTC", startsAt: periodStart.toISOString(), endsAt: new Date(periodEndExclusive.getTime() - 1).toISOString() }, generatedAt };
    if (id === "overview") {
      return { data: {
        ...meta,
        totals: { actual: money(totals.actualMinor), committed: money(totals.committedMinor), rejected: money(totals.rejectedMinor), other: money(totals.otherMinor) },
        counts: { ...counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) },
        definitions: { actual: "Approved expenses.", committed: "Pending, in-review, and flagged expenses.", rejected: "Rejected expenses; excluded from actual and committed spend.", currency: "Organization base currency; no FX conversion is applied." },
      } };
    }
    const field = id === "department-spend" ? "departmentId" : id === "project-spend" ? "projectId" : id === "vendor-spend" ? "vendorId" : "category";
    const grouped = await db.expense.groupBy({
      by: [field, "status"], where: id === "project-spend" || id === "vendor-spend" ? { ...reportWhere, [field]: { not: null } } : reportWhere,
      _sum: { amountMinor: true }, _count: { _all: true },
    });
    const keys = [...new Set(grouped.map((row) => row[field]).filter((value) => value !== null))];
    let labels = new Map();
    if (id === "department-spend" && keys.length) {
      const records = await db.department.findMany({ where: { organizationId, id: { in: keys } }, select: { id: true, name: true } });
      labels = new Map(records.map((item) => [item.id, item.name]));
    } else if (id === "project-spend" && keys.length) {
      const records = await db.corporateProject.findMany({ where: { organizationId, id: { in: keys } }, select: { id: true, code: true, name: true } });
      labels = new Map(records.map((item) => [item.id, { code: item.code, name: item.name }]));
    } else if (id === "vendor-spend" && keys.length) {
      const records = await db.corporateVendor.findMany({ where: { organizationId, id: { in: keys } }, select: { id: true, code: true, name: true } });
      labels = new Map(records.map((item) => [item.id, { code: item.code, name: item.name }]));
    }
    const byKey = new Map();
    for (const row of grouped) {
      const key = String(row[field]);
      if (!byKey.has(key)) byKey.set(key, { key, actualMinor: 0n, committedMinor: 0n, rejectedMinor: 0n, otherMinor: 0n, expenseCount: 0 });
      const item = byKey.get(key);
      addCorporateReportAmount(item, row.status, row._sum.amountMinor || 0n, row._count._all);
    }
    const data = [...byKey.values()].map((item) => ({
      id: item.key,
      ...(id === "category-spend" ? { name: item.key } : id === "department-spend" ? { name: labels.get(item.key) || "Department" } : { ...labels.get(item.key) }),
      actual: money(item.actualMinor), committed: money(item.committedMinor), rejected: money(item.rejectedMinor),
      other: money(item.otherMinor), expenseCount: item.expenseCount,
    })).sort((a, b) => {
      const left = BigInt(a.actual.amountMinor) + BigInt(a.committed.amountMinor);
      const right = BigInt(b.actual.amountMinor) + BigInt(b.committed.amountMinor);
      return left === right ? String(a.name || a.code || a.id).localeCompare(String(b.name || b.code || b.id)) : left > right ? -1 : 1;
    });
    return { data, meta };
  }

  if (resource === "settings" && !write) {
    if (id && id !== "history") throw new ApiError(404, "NOT_FOUND", "Unknown settings endpoint.");
    if (id === "history") {
      const events = await db.corporateOrganizationSettingsEvent.findMany({
        where: { organizationId }, orderBy: { version: "desc" }, take: 100,
      });
      return { data: events.map((event) => ({
        id: event.id, action: event.action, version: event.version,
        snapshot: event.snapshot, reason: event.reason, actorId: event.actorId, createdAt: event.createdAt,
      })) };
    }
    return { data: {
      id: organization.id, name: organization.name, currency: organization.currency,
      timezone: organization.timezone, fiscalYearStartMonth: organization.fiscalYearStartMonth,
      version: organization.version,
    } };
  }

  if (resource === "settings" && write && !id) {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Only organization owners and admins may change organization settings.");
    const input = z.object({
      name: z.string().trim().min(1).max(200),
      currency: z.string().trim().regex(/^[A-Z]{3}$/),
      timezone: z.string().trim().min(1).max(100),
      fiscalYearStartMonth: z.number().int().min(1).max(12),
      expectedVersion: z.number().int().positive(),
      reason: z.string().trim().min(1).max(500),
      idempotencyKey: z.string().trim().min(1).max(200).optional(),
    }).parse(await request.json());
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: input.timezone });
    } catch {
      throw new ApiError(422, "INVALID_TIMEZONE", "Use a valid IANA time-zone identifier.");
    }
    const headerKey = request.headers.get("idempotency-key");
    const idempotencyKey = input.idempotencyKey || headerKey;
    if (!idempotencyKey) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "An Idempotency-Key is required for organization settings changes.");
    if (headerKey && input.idempotencyKey && headerKey !== input.idempotencyKey) {
      throw new ApiError(400, "IDEMPOTENCY_KEY_MISMATCH", "The body and header idempotency keys must match.");
    }
    const snapshot = {
      name: input.name, currency: input.currency, timezone: input.timezone,
      fiscalYearStartMonth: input.fiscalYearStartMonth,
      version: input.expectedVersion + 1,
    };
    const saved = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
      const previous = await tx.corporateOrganizationSettingsEvent.findUnique({
        where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
      });
      if (previous) {
        if (previous.reason !== input.reason || JSON.stringify(stableJson(previous.snapshot)) !== JSON.stringify(stableJson(snapshot))) {
          throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for different organization settings.");
        }
        return previous.snapshot;
      }
      const current = await tx.organization.findUnique({ where: { id: organizationId } });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Organization not found.");
      if (current.version !== input.expectedVersion) {
        throw new ApiError(409, "VERSION_CONFLICT", "Organization settings changed. Refresh before saving.");
      }
      if (current.currency !== input.currency) {
        const [expenseCount, budgetCount, projectBudgetCount, allocatedDepartmentCount, policyCount] = await Promise.all([
          tx.expense.count({ where: { organizationId } }),
          tx.budgetPlan.count({ where: { organizationId } }),
          tx.corporateProjectBudget.count({ where: { organizationId } }),
          tx.department.count({ where: { organizationId, budgetMinor: { not: 0n } } }),
          tx.corporateExpensePolicy.count({ where: { organizationId } }),
        ]);
        if (expenseCount || budgetCount || projectBudgetCount || allocatedDepartmentCount || policyCount) {
          throw new ApiError(409, "CURRENCY_CHANGE_REQUIRES_MIGRATION", "Organization currency cannot change after financial records or non-zero allocations exist. Use a reviewed financial migration instead.");
        }
      }
      const changed = await tx.organization.updateMany({
        where: { id: organizationId, version: input.expectedVersion },
        data: {
          name: input.name, currency: input.currency, timezone: input.timezone,
          fiscalYearStartMonth: input.fiscalYearStartMonth, version: { increment: 1 },
        },
      });
      if (changed.count !== 1) throw new ApiError(409, "VERSION_CONFLICT", "Organization settings changed. Refresh before saving.");
      await tx.corporateOrganizationSettingsEvent.create({
        data: { organizationId, actorId: user.id, action: "UPDATE", version: snapshot.version, snapshot, reason: input.reason, idempotencyKey },
      });
      return snapshot;
    });
    return { data: saved };
  }

  // Receipt bytes are private organization data. The API stores one validated image
  // per expense and only returns bytes through this authenticated download route.
  if (resource === "expenses" && id && action === "receipt" && request.method === "POST") {
    const expense = await db.expense.findFirst({ where: { id, organizationId }, select: { id: true, employeeId: true, receipt: { select: { id: true } } } });
    if (!expense) throw new ApiError(404, "NOT_FOUND", "Expense not found.");
    if (expense.employeeId !== user.id && !canManageDepartments(role) && !canDecideExpenses(role)) {
      throw new ApiError(403, "FORBIDDEN", "You cannot attach a receipt to this expense.");
    }
    if (expense.receipt) throw new ApiError(409, "RECEIPT_ALREADY_EXISTS", "A receipt is already attached to this expense.");
    const form = await request.formData();
    const file = form.get("file");
    const { buffer, mimeType } = await validateReceiptUpload(file);
    const suppliedName = typeof file.name === "string" ? file.name : "receipt";
    const fileName = suppliedName.replace(/[\/\r\n\0]/g, "_").slice(0, 180) || "receipt";
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const stored = await putReceiptObject({ organizationId, expenseId: id, buffer, mimeType });
    let receipt;
    try {
      receipt = await db.$transaction(async (tx) => {
        const created = await tx.corporateExpenseReceipt.create({ data: {
          organizationId, expenseId: id, uploadedById: user.id, fileName,
          contentType: mimeType, sizeBytes: buffer.length, sha256,
          storageProvider: stored.storageProvider, objectKey: stored.objectKey, data: stored.data,
        }, select: { id: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true } });
        await tx.corporateExpenseReceiptEvent.create({ data: {
          organizationId, expenseId: id, actorId: user.id, action: "UPLOADED",
          fileName, contentType: mimeType, sizeBytes: buffer.length, sha256,
          storageProvider: stored.storageProvider, objectKey: stored.objectKey,
        } });
        return created;
      });
    } catch (error) {
      if (stored.storageProvider === "r2" && stored.objectKey) {
        try {
          await db.$transaction((tx) => enqueueCorporateReceiptObjectCleanup(tx, {
            organizationId, objectKey: stored.objectKey,
          }));
        } catch {
          // If the database is unavailable, make one best-effort immediate cleanup attempt.
          try { await deleteReceiptObject(stored.objectKey); } catch { /* requires operational reconciliation */ }
        }
      }
      throw error;
    }
    return { data: { ...receipt, state: "available", sha256 } };
  }
  if (resource === "expenses" && id && action === "receipt-delete" && write) {
    const expense = await db.expense.findFirst({
      where: { id, organizationId },
      select: { id: true, employeeId: true, receipt: { select: {
        id: true, fileName: true, contentType: true, sizeBytes: true, sha256: true,
        storageProvider: true, objectKey: true,
      } } },
    });
    if (!expense) throw new ApiError(404, "NOT_FOUND", "Expense not found.");
    if (expense.employeeId !== user.id && !canManageDepartments(role) && !canDecideExpenses(role)) {
      throw new ApiError(403, "FORBIDDEN", "You cannot remove a receipt from this expense.");
    }
    if (!expense.receipt) throw new ApiError(404, "RECEIPT_NOT_FOUND", "No receipt is attached to this expense.");
    const receipt = expense.receipt;
    await db.$transaction(async (tx) => {
      const removed = await tx.corporateExpenseReceipt.deleteMany({
        where: { id: receipt.id, expenseId: id, organizationId },
      });
      if (removed.count !== 1) throw new ApiError(409, "RECEIPT_CHANGED_CONCURRENTLY", "The receipt changed. Refresh before retrying.");
      await tx.corporateExpenseReceiptEvent.create({ data: {
        organizationId, expenseId: id, actorId: user.id, action: "DELETED",
        fileName: receipt.fileName, contentType: receipt.contentType, sizeBytes: receipt.sizeBytes,
        sha256: receipt.sha256, storageProvider: receipt.storageProvider, objectKey: receipt.objectKey,
      } });
      if (receipt.storageProvider === "r2" && receipt.objectKey) {
        await enqueueCorporateReceiptObjectCleanup(tx, { organizationId, objectKey: receipt.objectKey });
      }
    });
    // R2 cleanup is durable and asynchronous; the private key is never returned to the caller.
    const storageCleanup = receipt.storageProvider === "r2" && receipt.objectKey ? "pending" : "not_required";
    return { data: { id: receipt.id, state: "deleted", storageCleanup } };
  }
  if (resource === "expenses" && id && action === "receipt" && request.method === "GET") {
    const receipt = await db.corporateExpenseReceipt.findFirst({
      where: { expenseId: id, organizationId },
      select: { fileName: true, contentType: true, sizeBytes: true, sha256: true, storageProvider: true, objectKey: true, data: true },
    });
    if (!receipt) throw new ApiError(404, "RECEIPT_NOT_FOUND", "No receipt is attached to this expense.");
    const bytes = await getReceiptObject(receipt);
    const safeName = receipt.fileName.replace(/["\\\r\n]/g, "_");
    return new Response(new Uint8Array(bytes), { status: 200, headers: {
      ...Object.fromEntries(corsHeaders(request).entries()),
      "Content-Type": receipt.contentType,
      "Content-Disposition": `attachment; filename="${safeName}"`,
      "Content-Length": String(bytes.length),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "X-Receipt-SHA256": receipt.sha256,
    } });
  }

  if (resource === "policies" && id === "approvals" && !write) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot view approval policies.");
    const policy = await db.corporateApprovalPolicy.findUnique({
      where: { organizationId }, include: { stages: { orderBy: { sequence: "asc" } } },
    });
    return { data: policy ? {
      id: policy.id, organizationId, version: policy.version,
      stages: policy.stages.map((stage) => ({ sequence: stage.sequence, requiredRole: stage.requiredRole, label: stage.label })),
      updatedAt: policy.updatedAt,
    } : { id: null, organizationId, version: 0, stages: [], updatedAt: null } };
  }

  if (write && resource === "policies" && id === "approvals") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage approval policies.");
    const data = approvalPolicyInput.parse(await request.json());
    const eligibleRoles = [...new Set(data.stages.map((stage) => stage.requiredRole))];
    for (const requiredRole of eligibleRoles) {
      const eligible = await db.organizationMember.findFirst({
        where: {
          organizationId, status: "ACTIVE",
          role: { in: requiredRole === "APPROVER"
            ? ["APPROVER", "FINANCE_MANAGER", "OWNER", "ADMIN"]
            : ["FINANCE_MANAGER", "OWNER", "ADMIN"] },
        },
        select: { userId: true },
      });
      if (!eligible) throw new ApiError(422, "APPROVAL_ROLE_UNSTAFFED", `No active member can satisfy the ${requiredRole} approval stage.`);
    }
    const current = await db.corporateApprovalPolicy.findUnique({ where: { organizationId } });
    if ((current?.version ?? 0) !== data.expectedVersion) throw new ApiError(409, "VERSION_CONFLICT", "The approval policy changed. Refresh before saving.");
    const saved = await db.$transaction(async (tx) => {
      if (!current) {
        return tx.corporateApprovalPolicy.create({
          data: {
            organizationId, createdById: user.id, updatedById: user.id,
            stages: { create: data.stages.map((stage, index) => ({ sequence: index + 1, requiredRole: stage.requiredRole, label: stage.label })) },
          },
          include: { stages: { orderBy: { sequence: "asc" } } },
        });
      }
      const updated = await tx.corporateApprovalPolicy.updateMany({
        where: { organizationId, version: data.expectedVersion },
        data: { version: { increment: 1 }, updatedById: user.id },
      });
      if (!updated.count) throw new ApiError(409, "VERSION_CONFLICT", "The approval policy changed. Refresh before saving.");
      await tx.corporateApprovalPolicyStage.deleteMany({ where: { policyId: current.id } });
      await tx.corporateApprovalPolicyStage.createMany({
        data: data.stages.map((stage, index) => ({ policyId: current.id, sequence: index + 1, requiredRole: stage.requiredRole, label: stage.label })),
      });
      return tx.corporateApprovalPolicy.findUnique({ where: { organizationId }, include: { stages: { orderBy: { sequence: "asc" } } } });
    });
    return { data: { id: saved.id, organizationId, version: saved.version, stages: saved.stages.map((stage) => ({ sequence: stage.sequence, requiredRole: stage.requiredRole, label: stage.label })), updatedAt: saved.updatedAt } };
  }

  if (resource === "policies" && id === "expenses" && !write) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot view expense policies.");
    const policy = await db.corporateExpensePolicy.findUnique({ where: { organizationId } });
    return { data: policy ? {
      id: policy.id, organizationId, maxExpenseMinor: policy.maxExpenseMinor === null ? null : minorDto(policy.maxExpenseMinor),
      allowedCategories: policy.allowedCategories, version: policy.version, createdAt: policy.createdAt, updatedAt: policy.updatedAt,
    } : { id: null, organizationId, maxExpenseMinor: null, allowedCategories: [], version: 0, createdAt: null, updatedAt: null } };
  }

  if (write && resource === "policies" && id === "expenses") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage expense policies.");
    const data = expensePolicyInput.parse(await request.json());
    const current = await db.corporateExpensePolicy.findUnique({ where: { organizationId } });
    if (!current) {
      if (data.expectedVersion !== 0) throw new ApiError(409, "VERSION_CONFLICT", "The expense policy does not exist at the expected version.");
      const created = await db.corporateExpensePolicy.create({
        data: {
          organizationId, maxExpenseMinor: data.maxExpenseMinor === null ? null : BigInt(data.maxExpenseMinor),
          allowedCategories: data.allowedCategories, createdById: user.id, updatedById: user.id,
        },
      });
      return { data: { id: created.id, organizationId, maxExpenseMinor: created.maxExpenseMinor === null ? null : minorDto(created.maxExpenseMinor), allowedCategories: created.allowedCategories, version: created.version } };
    }
    const updated = await db.corporateExpensePolicy.updateMany({
      where: { organizationId, version: data.expectedVersion },
      data: {
        maxExpenseMinor: data.maxExpenseMinor === null ? null : BigInt(data.maxExpenseMinor),
        allowedCategories: data.allowedCategories, updatedById: user.id, version: { increment: 1 },
      },
    });
    if (!updated.count) throw new ApiError(409, "VERSION_CONFLICT", "The expense policy changed. Refresh before saving.");
    const saved = await db.corporateExpensePolicy.findUnique({ where: { organizationId } });
    return { data: { id: saved.id, organizationId, maxExpenseMinor: saved.maxExpenseMinor === null ? null : minorDto(saved.maxExpenseMinor), allowedCategories: saved.allowedCategories, version: saved.version } };
  }


  if (resource === "notifications" && !write) {
    const rawLimit = query.get("limit");
    const limit = rawLimit === null ? 30 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (rawLimit !== null && !/^\d+$/.test(rawLimit))) {
      throw new ApiError(400, "INVALID_PAGE_SIZE", "Notification page size must be an integer between 1 and 100.");
    }
    const unreadOnly = query.get("unread") === "true";
    const [items, unreadCount] = await Promise.all([
      db.corporateNotification.findMany({
        where: { organizationId, recipientId: user.id, ...(unreadOnly ? { readAt: null } : {}) },
        orderBy: { createdAt: "desc" }, take: limit,
        select: { id: true, type: true, title: true, body: true, resourceType: true, resourceId: true, readAt: true, emailStatus: true, emailAttempts: true, lastEmailError: true, emailSentAt: true, createdAt: true },
      }),
      db.corporateNotification.count({ where: { organizationId, recipientId: user.id, readAt: null } }),
    ]);
    return { data: items, unreadCount, meta: { limit } };
  }
  if (write && resource === "notifications" && id === "read-all") {
    const updated = await db.corporateNotification.updateMany({
      where: { organizationId, recipientId: user.id, readAt: null }, data: { readAt: new Date() },
    });
    return { data: { markedRead: updated.count } };
  }
  if (write && resource === "notifications" && id && action === "read") {
    const updated = await db.corporateNotification.updateMany({
      where: { id, organizationId, recipientId: user.id, readAt: null }, data: { readAt: new Date() },
    });
    if (!updated.count) {
      const existing = await db.corporateNotification.findFirst({ where: { id, organizationId, recipientId: user.id }, select: { id: true, readAt: true } });
      if (!existing) throw new ApiError(404, "NOT_FOUND", "Notification not found.");
      return { data: existing };
    }
    return { data: await db.corporateNotification.findUnique({ where: { id }, select: { id: true, readAt: true } }) };
  }
  if (write && resource === "notifications" && id && action === "retry") {
    const notification = await db.corporateNotification.findFirst({
      where: { id, organizationId, recipientId: user.id },
      select: { id: true, emailStatus: true },
    });
    if (!notification) throw new ApiError(404, "NOT_FOUND", "Notification not found.");
    if (notification.emailStatus === "SENT") throw new ApiError(409, "ALREADY_DELIVERED", "This notification email has already been delivered.");
    await deliverCorporateNotification(id);
    const latest = await db.corporateNotification.findUnique({ where: { id }, select: { id: true, emailStatus: true, emailAttempts: true, lastEmailError: true, emailSentAt: true } });
    return { data: latest };
  }

  if (resource === "members" && !write) {
    const limit = parseListLimit(query);
    const cursor = parseListCursor(query.get("cursor"));
    const rows = await db.organizationMember.findMany({
      where: { organizationId, ...listCursorWhere(cursor) },
      include: { user: { select: { id: true, name: true, email: true, imageUrl: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const members = rows.slice(0, limit);
    return {
      data: members.map((member) => ({
        id: member.id, userId: member.userId, name: member.user.name, email: member.user.email,
        imageUrl: member.user.imageUrl, role: member.role, status: member.status,
        joinedAt: member.joinedAt, createdAt: member.createdAt,
      })),
      page: { limit, hasMore, nextCursor: hasMore ? encodeListCursor(members[members.length - 1]) : null },
    };
  }

  if (resource === "invitations" && !write) {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot view invitations.");
    const limit = parseListLimit(query);
    const cursor = parseListCursor(query.get("cursor"));
    const rows = await db.organizationInvitation.findMany({
      where: { organizationId, ...listCursorWhere(cursor) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select: { id: true, email: true, role: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdAt: true },
    });
    const hasMore = rows.length > limit;
    const invitations = rows.slice(0, limit);
    return {
      data: invitations,
      page: { limit, hasMore, nextCursor: hasMore ? encodeListCursor(invitations[invitations.length - 1]) : null },
    };
  }

  if (write && resource === "invitations" && !id) {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot invite members.");
    const data = invitationInput.parse(await request.json());
    if (data.role === "ADMIN" && role !== "OWNER") {
      throw new ApiError(403, "FORBIDDEN", "Only an organization owner can invite an administrator.");
    }
    const email = data.email.toLowerCase();
    const existingUser = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
    if (existingUser) {
      const existingMembership = await db.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: existingUser.id } },
      });
      if (existingMembership?.role === "OWNER") throw new ApiError(409, "OWNER_INVITATION_BLOCKED", "The organization owner cannot be invited or have their owner role replaced.");
      if (existingMembership?.status === "ACTIVE") throw new ApiError(409, "ALREADY_A_MEMBER", "This person is already an active organization member.");
    }
    const pendingInvitation = await db.organizationInvitation.findFirst({
      where: { organizationId, email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    if (pendingInvitation) throw new ApiError(409, "INVITATION_ALREADY_PENDING", "An active invitation already exists for this email address.");

    const frontendOrigin = process.env.FRONTEND_ORIGIN;
    if (!frontendOrigin && process.env.NODE_ENV === "production") {
      throw new ApiError(503, "INVITATION_DELIVERY_UNAVAILABLE", "The corporate frontend origin is not configured.");
    }
    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invitation = await db.$transaction(async (tx) => {
      const created = await tx.organizationInvitation.create({
        data: { organizationId, email, role: data.role, tokenHash, invitedById: user.id, expiresAt },
      });
      await tx.corporateMembershipEvent.create({
        data: {
          organizationId, actorId: user.id, invitationId: created.id,
          action: "INVITED", snapshot: { role: created.role, expiresAt: created.expiresAt.toISOString() },
        },
      });
      return created;
    });
    const origin = frontendOrigin || "http://localhost:3001";
    const acceptUrl = `${origin.replace(/\/$/, "")}/invitations/accept?token=${encodeURIComponent(rawToken)}`;
    const delivery = await sendEmail({
      to: email,
      subject: `Invitation to join ${organization.name} on Wolverine`,
      text: `You have been invited to join ${organization.name} as ${data.role.replaceAll("_", " ").toLowerCase()}. Sign in with this email address and accept the invitation: ${acceptUrl}\n\nThis invitation expires in 7 days. If you were not expecting it, you can ignore this email.`,
    });
    if (!delivery.success) {
      await db.$transaction(async (tx) => {
        const revokedAt = new Date();
        await tx.organizationInvitation.update({ where: { id: invitation.id }, data: { revokedAt } });
        await tx.corporateMembershipEvent.create({
          data: {
            organizationId, actorId: user.id, invitationId: invitation.id,
            action: "REVOKED", reason: "Invitation delivery failed",
            snapshot: { role: invitation.role, cause: "DELIVERY_FAILED" }, createdAt: revokedAt,
          },
        });
      });
      throw new ApiError(503, "INVITATION_DELIVERY_FAILED", "The invitation could not be delivered. Check email configuration and try again.");
    }
    return { data: { id: invitation.id, email, role: invitation.role, expiresAt, delivery: "sent" } };
  }

  if (write && resource === "invitations" && id && action === "revoke") {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot revoke invitations.");
    const revoked = await db.$transaction(async (tx) => {
      const invitation = await tx.organizationInvitation.findFirst({
        where: { id, organizationId, acceptedAt: null, revokedAt: null },
      });
      if (!invitation) return false;
      const changed = await tx.organizationInvitation.updateMany({
        where: { id, organizationId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (changed.count !== 1) return false;
      await tx.corporateMembershipEvent.create({
        data: {
          organizationId, actorId: user.id, invitationId: id, action: "REVOKED",
          snapshot: { role: invitation.role, expiresAt: invitation.expiresAt.toISOString() },
        },
      });
      return true;
    });
    if (!revoked) throw new ApiError(404, "NOT_FOUND", "Pending invitation not found.");
    return { data: { id, revoked: true } };
  }

  if (write && resource === "members" && id && action === "role") {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage members.");
    const data = memberRoleInput.parse(await request.json());
    if (data.role === "ADMIN" && role !== "OWNER") throw new ApiError(403, "FORBIDDEN", "Only an organization owner can assign the administrator role.");
    const updated = await db.$transaction(async (tx) => {
      const target = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      if (!target || target.role === "OWNER") throw new ApiError(404, "NOT_FOUND", "Editable organization member not found.");
      if (target.role === data.role) return target;
      const changed = await tx.organizationMember.updateMany({
        where: { id, organizationId, role: target.role },
        data: { role: data.role },
      });
      if (changed.count !== 1) throw new ApiError(409, "MEMBER_CHANGED_CONCURRENTLY", "The member changed while this update was being applied. Refresh and try again.");
      const member = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      await tx.corporateMembershipEvent.create({
        data: {
          organizationId, actorId: user.id, targetUserId: target.userId,
          action: "ROLE_CHANGED",
          snapshot: { previousRole: target.role, role: member.role, status: member.status },
        },
      });
      return member;
    });
    return { data: { id: updated.id, role: updated.role, status: updated.status } };
  }

  if (write && resource === "members" && id && action === "reactivate") {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage members.");
    const updated = await db.$transaction(async (tx) => {
      const target = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      if (!target || target.role === "OWNER") throw new ApiError(404, "NOT_FOUND", "Reactivatable organization member not found.");
      if (target.status !== "SUSPENDED") {
        throw new ApiError(409, "MEMBER_NOT_SUSPENDED", "Only a suspended organization member can be reactivated.");
      }
      const changed = await tx.organizationMember.updateMany({
        where: { id, organizationId, status: "SUSPENDED" },
        data: { status: "ACTIVE" },
      });
      if (changed.count !== 1) throw new ApiError(409, "MEMBER_CHANGED_CONCURRENTLY", "The member status changed while reactivation was being applied. Refresh and try again.");
      const member = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      await tx.corporateMembershipEvent.create({
        data: {
          organizationId, actorId: user.id, targetUserId: target.userId,
          action: "MEMBER_REACTIVATED",
          snapshot: { role: member.role, previousStatus: target.status, status: member.status },
        },
      });
      return member;
    });
    return { data: { id: updated.id, status: updated.status } };
  }

  if (write && resource === "members" && id && action === "suspend") {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage members.");
    const updated = await db.$transaction(async (tx) => {
      const target = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      if (!target || target.role === "OWNER") throw new ApiError(404, "NOT_FOUND", "Suspendable organization member not found.");
      if (target.userId === user.id) throw new ApiError(409, "SELF_SUSPENSION_BLOCKED", "You cannot suspend your own organization access.");
      if (target.status === "SUSPENDED") return target;
      const changed = await tx.organizationMember.updateMany({
        where: { id, organizationId, status: target.status },
        data: { status: "SUSPENDED" },
      });
      if (changed.count !== 1) throw new ApiError(409, "MEMBER_CHANGED_CONCURRENTLY", "The member status changed while this update was being applied. Refresh and try again.");
      const member = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      await tx.corporateMembershipEvent.create({
        data: {
          organizationId, actorId: user.id, targetUserId: target.userId,
          action: "MEMBER_SUSPENDED",
          snapshot: { role: member.role, previousStatus: target.status, status: member.status },
        },
      });
      return member;
    });
    return { data: { id: updated.id, status: updated.status } };
  }

  if (write && resource === "members" && id && action === "transfer-ownership") {
    if (role !== "OWNER") throw new ApiError(403, "FORBIDDEN", "Only the current organization owner can transfer ownership.");
    const data = z.object({ reason: z.string().trim().min(1).max(500) }).parse(await request.json());
    const transfer = await db.$transaction(async (tx) => {
      const organization = await tx.organization.findFirst({
        where: { id: organizationId, ownerId: user.id },
        select: { id: true, ownerId: true },
      });
      if (!organization) throw new ApiError(409, "OWNER_CHANGED_CONCURRENTLY", "Organization ownership changed. Refresh and try again.");
      const target = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      if (!target || target.status !== "ACTIVE" || target.role === "OWNER") {
        throw new ApiError(409, "INVALID_OWNERSHIP_TARGET", "Choose an active non-owner organization member.");
      }
      const otherOwnedOrganization = await tx.organization.findFirst({
        where: { ownerId: target.userId, id: { not: organizationId } },
        select: { id: true },
      });
      if (otherOwnedOrganization) {
        throw new ApiError(409, "TARGET_ALREADY_OWNS_ORGANIZATION", "The selected member already owns another organization and cannot become the owner under the current ownership model.");
      }
      const demoted = await tx.organizationMember.updateMany({
        where: { organizationId, userId: user.id, role: "OWNER", status: "ACTIVE" },
        data: { role: "ADMIN" },
      });
      if (demoted.count !== 1) throw new ApiError(409, "OWNER_CHANGED_CONCURRENTLY", "Your owner membership changed. Refresh and try again.");
      const promoted = await tx.organizationMember.updateMany({
        where: { id, organizationId, userId: target.userId, role: target.role, status: "ACTIVE" },
        data: { role: "OWNER" },
      });
      if (promoted.count !== 1) throw new ApiError(409, "MEMBER_CHANGED_CONCURRENTLY", "The selected member changed. Refresh and try again.");
      const changed = await tx.organization.updateMany({
        where: { id: organizationId, ownerId: user.id },
        data: { ownerId: target.userId },
      });
      if (changed.count !== 1) throw new ApiError(409, "OWNER_CHANGED_CONCURRENTLY", "Organization ownership changed. Refresh and try again.");
      await tx.corporateMembershipEvent.create({
        data: {
          organizationId, actorId: user.id, targetUserId: target.userId,
          action: "OWNER_TRANSFERRED", reason: data.reason,
          snapshot: { previousOwnerId: user.id, ownerId: target.userId, previousRole: target.role, previousOwnerRole: "OWNER", previousOwnerNewRole: "ADMIN" },
        },
      });
      return { previousOwnerId: user.id, ownerId: target.userId };
    });
    return { data: transfer };
  }

  if (write && resource === "members" && id && action === "remove") {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage members.");
    const data = z.object({ reason: z.string().trim().min(1).max(500) }).parse(await request.json());
    const removed = await db.$transaction(async (tx) => {
      const target = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      if (!target || target.role === "OWNER") {
        throw new ApiError(409, "OWNER_TRANSFER_REQUIRED", "An organization owner cannot be removed. Transfer ownership first.");
      }
      if (target.userId === user.id) {
        throw new ApiError(409, "SELF_REMOVAL_BLOCKED", "You cannot remove your own organization access.");
      }
      if (target.role === "ADMIN" && role !== "OWNER") {
        throw new ApiError(403, "FORBIDDEN", "Only the organization owner can remove an administrator.");
      }
      if (target.status === "REMOVED") {
        throw new ApiError(409, "MEMBER_ALREADY_REMOVED", "This member has already been removed.");
      }
      const [activeAssignment, ownedProject] = await Promise.all([
        tx.corporateApprovalAssignment.findFirst({
          where: { organizationId, reviewerId: target.userId, status: "ACTIVE" },
          select: { id: true },
        }),
        tx.corporateProject.findFirst({
          where: { organizationId, ownerId: target.userId, status: { in: ["PLANNED", "ACTIVE", "ON_HOLD"] } },
          select: { id: true },
        }),
      ]);
      if (activeAssignment) {
        throw new ApiError(409, "MEMBER_HAS_ACTIVE_APPROVALS", "Reassign this member's active approval assignments before removal.");
      }
      if (ownedProject) {
        throw new ApiError(409, "MEMBER_OWNS_ACTIVE_PROJECTS", "Reassign this member's active projects before removal.");
      }
      const changed = await tx.organizationMember.updateMany({
        where: { id, organizationId, status: target.status, role: target.role },
        data: { status: "REMOVED" },
      });
      if (changed.count !== 1) {
        throw new ApiError(409, "MEMBER_CHANGED_CONCURRENTLY", "The member changed while removal was being applied. Refresh and try again.");
      }
      const member = await tx.organizationMember.findFirst({ where: { id, organizationId } });
      await tx.corporateMembershipEvent.create({
        data: {
          organizationId, actorId: user.id, targetUserId: target.userId,
          action: "MEMBER_REMOVED", reason: data.reason,
          snapshot: { role: target.role, previousStatus: target.status, status: member.status },
        },
      });
      return member;
    });
    return { data: { id: removed.id, status: removed.status } };
  }

  if (write && resource === "departments") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage department allocations.");
    const data = departmentInput.parse(await request.json());
    const saved = await db.department.upsert({
      where: { organizationId_name: { organizationId, name: data.name } },
      update: { budgetMinor: BigInt(data.budgetMinor) },
      create: { ...data, budgetMinor: BigInt(data.budgetMinor), organizationId },
    });
    return { data: { ...saved, budgetMinor: minorDto(saved.budgetMinor) } };
  }


  if (resource === "integrations" && !write) {
    const integrations = await db.corporateIntegrationConnection.findMany({
      where: { organizationId, ...(id ? { id } : {}) },
      include: { events: { orderBy: { version: "desc" }, ...(id ? { take: 100 } : { take: 1 }) } },
      orderBy: [{ category: "asc" }, { displayName: "asc" }], take: 100,
    });
    if (id && !integrations.length) throw new ApiError(404, "NOT_FOUND", "Integration request not found.");
    const dto = (integration) => ({
      id: integration.id, organizationId: integration.organizationId,
      providerKey: integration.providerKey, category: integration.category,
      displayName: integration.displayName, status: integration.status,
      connectionEstablished: integration.status === "CONNECTED",
      version: integration.version, requestedById: integration.requestedById,
      createdAt: integration.createdAt, updatedAt: integration.updatedAt,
      latestEvent: integration.events?.[0] ? {
        action: integration.events[0].action, version: integration.events[0].version,
        reason: integration.events[0].reason, createdAt: integration.events[0].createdAt,
      } : null,
    });
    if (id) {
      const events = await db.corporateIntegrationEvent.findMany({
        where: { organizationId, integrationId: id }, orderBy: { version: "desc" }, take: 100,
      });
      return { data: dto(integrations[0]), events: events.map((event) => ({
        action: event.action, version: event.version, reason: event.reason,
        actorId: event.actorId, snapshot: event.snapshot, createdAt: event.createdAt,
      })) };
    }
    return { data: integrations.map(dto), meta };
  }

  if (resource === "integrations" && write && !id) {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Only organization owners and admins may request integrations.");
    const input = integrationRequestInput.parse(await request.json());
    const headerKey = request.headers.get("idempotency-key");
    if (!headerKey) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "An Idempotency-Key header is required.");
    const snapshot = { providerKey: input.providerKey, category: input.category, displayName: input.displayName, status: "REQUESTED" };
    const saved = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId + ":" + input.providerKey}))`;
      const previous = await tx.corporateIntegrationEvent.findUnique({
        where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: headerKey } },
        include: { integration: true },
      });
      if (previous) {
        if (previous.reason !== input.reason || JSON.stringify(stableJson(previous.snapshot)) !== JSON.stringify(stableJson(snapshot))) {
          throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different integration request.");
        }
        return { id: previous.integrationId, ...previous.snapshot, version: previous.version };
      }
      const existing = await tx.corporateIntegrationConnection.findUnique({
        where: { organizationId_providerKey: { organizationId, providerKey: input.providerKey } },
      });
      let integration;
      if (existing) {
        if (existing.status !== "CANCELLED") throw new ApiError(409, "INTEGRATION_ALREADY_EXISTS", "An integration request or connection already exists for this provider.");
        integration = await tx.corporateIntegrationConnection.update({
          where: { id: existing.id },
          data: { category: input.category, displayName: input.displayName, status: "REQUESTED", version: { increment: 1 }, requestedById: user.id, updatedById: user.id, idempotencyKey: headerKey },
        });
      } else {
        integration = await tx.corporateIntegrationConnection.create({
          data: { organizationId, providerKey: input.providerKey, category: input.category, displayName: input.displayName, status: "REQUESTED", requestedById: user.id, updatedById: user.id, idempotencyKey: headerKey },
        });
      }
      await tx.corporateIntegrationEvent.create({
        data: {
          organizationId, integrationId: integration.id, actorId: user.id,
          action: existing ? "REQUESTED_AGAIN" : "REQUESTED",
          version: integration.version, reason: input.reason, snapshot,
          idempotencyKey: headerKey,
        },
      });
      return { id: integration.id, ...snapshot, version: integration.version };
    });
    return { data: { id: saved.id, organizationId, providerKey: saved.providerKey, category: saved.category, displayName: saved.displayName, status: saved.status, connectionEstablished: saved.status === "CONNECTED", version: saved.version } };
  }

  if (resource === "integrations" && write && id && action === "cancel") {
    if (!canManageMembers(role)) throw new ApiError(403, "FORBIDDEN", "Only organization owners and admins may cancel integration requests.");
    const input = integrationCancelInput.parse(await request.json());
    const headerKey = request.headers.get("idempotency-key");
    if (!headerKey) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "An Idempotency-Key header is required.");
    const saved = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId + ":" + id}))`;
      const previous = await tx.corporateIntegrationEvent.findUnique({
        where: { organizationId_idempotencyKey: { organizationId, idempotencyKey: headerKey } },
        include: { integration: true },
      });
      if (previous) {
        if (previous.integrationId !== id || previous.reason !== input.reason || previous.action !== "CANCELLED") {
          throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for another operation.");
        }
        return { id: previous.integrationId, ...previous.snapshot, version: previous.version };
      }
      const current = await tx.corporateIntegrationConnection.findFirst({ where: { id, organizationId } });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Integration request not found.");
      if (current.version !== input.expectedVersion) throw new ApiError(409, "VERSION_CONFLICT", "Integration request changed. Refresh before cancelling.");
      if (current.status !== "REQUESTED") throw new ApiError(409, "INTEGRATION_NOT_CANCELLABLE", "Only a pending integration request can be cancelled.");
      const updated = await tx.corporateIntegrationConnection.update({
        where: { id }, data: { status: "CANCELLED", version: { increment: 1 }, updatedById: user.id, idempotencyKey: headerKey },
      });
      await tx.corporateIntegrationEvent.create({
        data: {
          organizationId, integrationId: id, actorId: user.id, action: "CANCELLED",
          version: updated.version, reason: input.reason,
          snapshot: { providerKey: updated.providerKey, category: updated.category, displayName: updated.displayName, status: updated.status },
          idempotencyKey: headerKey,
        },
      });
      return { id: updated.id, status: updated.status, version: updated.version };
    });
    return { data: { id: saved.id, status: saved.status, version: saved.version, connectionEstablished: saved.status === "CONNECTED" } };
  }

  if (write && resource === "vendors" && !id) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage vendors.");
    const key = request.headers.get("idempotency-key");
    if (!key) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(key);
    const data = vendorCreateInput.parse(await request.json());
    const defaultCurrency = data.defaultCurrency || currency;
    const riskLevel = data.riskLevel || "LOW";
    const result = await db.$transaction(async tx => {
      const vendor = await tx.corporateVendor.upsert({
        where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
        update: {},
        create: {
          organizationId, code: data.code, name: data.name, legalName: data.legalName ?? null,
          category: data.category, email: data.email ?? null, phone: data.phone ?? null,
          website: data.website ?? null, paymentTermsDays: data.paymentTermsDays,
          defaultCurrency, riskLevel, idempotencyKey, createdById: user.id, updatedById: user.id,
        },
      });
      const eventKey = idempotencyKey;
      const event = await tx.corporateVendorEvent.findUnique({ where: { vendorId_idempotencyKey: { vendorId: vendor.id, idempotencyKey: eventKey } } });
      const original = event?.snapshot || corporateVendorDto(vendor);
      const sameRequest = original.code === data.code && original.name === data.name &&
        original.legalName === (data.legalName ?? null) && original.category === data.category &&
        original.email === (data.email ?? null) && original.phone === (data.phone ?? null) &&
        original.website === (data.website ?? null) && original.paymentTermsDays === data.paymentTermsDays &&
        original.defaultCurrency === defaultCurrency && original.riskLevel === riskLevel;
      if (!sameRequest) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different vendor.");
      if (!event) await tx.corporateVendorEvent.create({
        data: { vendorId: vendor.id, actorId: user.id, action: "CREATE", reason: "Vendor created", version: 1, snapshot: corporateVendorDto(vendor), idempotencyKey: eventKey },
      });
      return vendor;
    });
    return { data: corporateVendorDto(result) };
  }
  if (write && resource === "vendors" && id && action === "update") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot update vendors.");
    const key = request.headers.get("idempotency-key");
    if (!key) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(key);
    const data = vendorUpdateInput.parse(await request.json());
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const current = await tx.corporateVendor.findFirst({ where: { id, organizationId } });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Vendor not found.");
      const prior = await tx.corporateVendorEvent.findUnique({ where: { vendorId_idempotencyKey: { vendorId: id, idempotencyKey } } });
      const nextProfile = {
        name: data.name, legalName: data.legalName, category: data.category, email: data.email,
        phone: data.phone, website: data.website, paymentTermsDays: data.paymentTermsDays,
        defaultCurrency: data.defaultCurrency, riskLevel: data.riskLevel,
      };
      if (prior) {
        const snapshot = prior.snapshot || {};
        const samePayload = prior.action === "UPDATE" && prior.reason === data.reason &&
          snapshot.version === data.expectedVersion + 1 && snapshot.updatedById === user.id &&
          Object.entries(nextProfile).every(([field, value]) => snapshot[field] === value);
        if (!samePayload) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different vendor update.");
        return current;
      }
      if (current.version !== data.expectedVersion) throw new ApiError(409, "VERSION_CONFLICT", "Vendor changed. Refresh before updating.");
      const updated = await tx.corporateVendor.updateMany({ where: { id, organizationId, version: data.expectedVersion }, data: { ...nextProfile, updatedById: user.id, version: { increment: 1 } } });
      if (!updated.count) throw new ApiError(409, "VERSION_CONFLICT", "Vendor changed. Refresh before updating.");
      const saved = await tx.corporateVendor.findUnique({ where: { id } });
      await tx.corporateVendorEvent.create({ data: {
        vendorId: id, actorId: user.id, action: "UPDATE", reason: data.reason,
        version: saved.version, snapshot: corporateVendorDto(saved), idempotencyKey,
      } });
      return saved;
    });
    return { data: corporateVendorDto(result) };
  }
  if (write && resource === "vendors" && id && action === "status") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot change vendor status.");
    const key = request.headers.get("idempotency-key");
    if (!key) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(key);
    const data = vendorStatusInput.parse(await request.json());
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const current = await tx.corporateVendor.findFirst({ where: { id, organizationId } });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Vendor not found.");
      const prior = await tx.corporateVendorEvent.findUnique({ where: { vendorId_idempotencyKey: { vendorId: id, idempotencyKey } } });
      if (prior) {
        if (prior.action !== "STATUS" || prior.reason !== data.reason || prior.snapshot.status !== data.status || prior.version !== data.expectedVersion + 1) {
          throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different vendor status change.");
        }
        return current;
      }
      if (!isVendorStatusTransitionAllowed(current.status, data.status)) throw new ApiError(409, "INVALID_VENDOR_STATE", "This vendor status transition is not allowed.");
      const changed = await tx.corporateVendor.updateMany({ where: { id, organizationId, version: data.expectedVersion }, data: { status: data.status, updatedById: user.id, version: { increment: 1 } } });
      if (!changed.count) throw new ApiError(409, "VERSION_CONFLICT", "Vendor changed. Refresh before changing its status.");
      const saved = await tx.corporateVendor.findUnique({ where: { id } });
      await tx.corporateVendorEvent.create({ data: {
        vendorId: id, actorId: user.id, action: "STATUS", reason: data.reason,
        version: saved.version, snapshot: corporateVendorDto(saved), idempotencyKey,
      } });
      return saved;
    });
    return { data: corporateVendorDto(result) };
  }

  if (write && resource === "projects" && !id) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage projects.");
    const rawKey = request.headers.get("idempotency-key");
    if (!rawKey) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(rawKey);
    const data = projectInput.parse(await request.json());
    if (data.startsAt && data.endsAt && data.endsAt < data.startsAt) throw new ApiError(400, "INVALID_PERIOD", "Project end date cannot precede its start date.");
    const ownerId = data.ownerId || user.id;
    const [department, owner] = await Promise.all([
      db.department.findFirst({ where: { id: data.departmentId, organizationId }, select: { id: true } }),
      db.organizationMember.findFirst({ where: { organizationId, userId: ownerId, status: "ACTIVE" }, select: { userId: true } }),
    ]);
    if (!department) throw new ApiError(404, "DEPARTMENT_NOT_FOUND", "Department not found in this organization.");
    if (!owner) throw new ApiError(422, "INVALID_PROJECT_OWNER", "Project owner must be an active organization member.");
    const project = await db.corporateProject.upsert({
      where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
      update: {},
      create: { organizationId, departmentId: data.departmentId, ownerId, code: data.code, name: data.name, description: data.description || null, startsAt: data.startsAt || null, endsAt: data.endsAt || null, idempotencyKey },
      include: { department: true, owner: true },
    });
    const sameRequest = project.departmentId === data.departmentId && project.ownerId === ownerId &&
      project.code === data.code && project.name === data.name && project.description === (data.description || null) &&
      project.startsAt?.getTime() === (data.startsAt || null)?.getTime() && project.endsAt?.getTime() === (data.endsAt || null)?.getTime();
    if (!sameRequest) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different project.");
    return { data: corporateProjectDto(project) };
  }
  if (write && resource === "projects" && id && action === "status") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot change project status.");
    const { status, expectedVersion } = projectStatusInput.parse(await request.json());
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const current = await tx.corporateProject.findFirst({ where: { id, organizationId }, select: { id: true, status: true, version: true } });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Project not found.");
      const transitions = { PLANNED: ["ACTIVE", "CANCELLED"], ACTIVE: ["ON_HOLD", "COMPLETED", "CANCELLED"], ON_HOLD: ["ACTIVE", "COMPLETED", "CANCELLED"], COMPLETED: [], CANCELLED: [] };
      if (!transitions[current.status].includes(status)) throw new ApiError(409, "INVALID_PROJECT_STATE", "This project status transition is not allowed.");
      if (["COMPLETED", "CANCELLED"].includes(status)) {
        const activeBudget = await tx.corporateProjectBudget.findFirst({ where: { projectId: id, organizationId, status: "ACTIVE" }, select: { id: true } });
        if (activeBudget) throw new ApiError(409, "ACTIVE_PROJECT_BUDGET", "Close active project budgets before completing or cancelling the project.");
      }
      const changed = await tx.corporateProject.updateMany({ where: { id, organizationId, version: expectedVersion }, data: { status, version: { increment: 1 } } });
      if (!changed.count) throw new ApiError(409, "VERSION_CONFLICT", "Project changed. Refresh before changing its status.");
    });
    const saved = await db.corporateProject.findFirst({ where: { id, organizationId }, include: { department: true, owner: true, budgets: { orderBy: { fiscalYear: "desc" }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } } } });
    return { data: corporateProjectDto(saved) };
  }

  if (write && resource === "project-budgets" && !id) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage project budgets.");
    const key = request.headers.get("idempotency-key");
    if (!key) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(key);
    const data = projectBudgetInput.parse(await request.json());
    if (data.periodEnd <= data.periodStart) throw new ApiError(400, "INVALID_PERIOD", "Project budget period end must be after its start.");
    const projectId = query.get("projectId");
    if (!projectId) throw new ApiError(400, "PROJECT_ID_REQUIRED", "The projectId query parameter is required.");
    const project = await db.corporateProject.findFirst({ where: { id: projectId, organizationId }, select: { id: true, status: true } });
    if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "Project not found in this organization.");
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${project.id}))`;
      const currentProject = await tx.corporateProject.findFirst({ where: { id: project.id, organizationId }, select: { status: true } });
      const replay = await tx.corporateProjectBudget.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } });
      if (replay) {
        const expectedReason = data.reason || "Initial project budget";
        if (replay.projectId !== project.id || replay.fiscalYear !== data.fiscalYear || replay.totalMinor !== BigInt(data.totalMinor) || replay.periodStart.getTime() !== data.periodStart.getTime() || replay.periodEnd.getTime() !== data.periodEnd.getTime() || replay.revisions[0]?.reason !== expectedReason) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different project budget.");
        return replay;
      }
      if (!currentProject || ["COMPLETED", "CANCELLED"].includes(currentProject.status)) throw new ApiError(409, "PROJECT_NOT_OPEN", "A completed or cancelled project cannot receive a new budget.");
      const existing = await tx.corporateProjectBudget.findUnique({ where: { projectId_fiscalYear: { projectId: project.id, fiscalYear: data.fiscalYear } }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } });
      if (existing) throw new ApiError(409, "PROJECT_BUDGET_EXISTS", "A budget already exists for this project and fiscal year.");
      const budget = await tx.corporateProjectBudget.create({ data: { organizationId, projectId: project.id, fiscalYear: data.fiscalYear, periodStart: data.periodStart, periodEnd: data.periodEnd, currency, totalMinor: BigInt(data.totalMinor), idempotencyKey, createdById: user.id } });
      await tx.corporateProjectBudgetRevision.create({ data: { budgetId: budget.id, version: 1, action: "CREATE", totalMinor: budget.totalMinor, snapshot: { fiscalYear: budget.fiscalYear, periodStart: budget.periodStart.toISOString(), periodEnd: budget.periodEnd.toISOString(), currency, totalMinor: data.totalMinor, status: "DRAFT" }, reason: data.reason || "Initial project budget", actorId: user.id, idempotencyKey } });
      return tx.corporateProjectBudget.findUnique({ where: { id: budget.id }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } });
    });
    return { data: projectBudgetDto(result) };
  }
  if (write && resource === "project-budgets" && id && action === "revise") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot revise project budgets.");
    const key = request.headers.get("idempotency-key");
    if (!key) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(key);
    const data = projectRevisionInput.parse(await request.json());
    if (data.periodEnd <= data.periodStart) throw new ApiError(400, "INVALID_PERIOD", "Project budget period end must be after its start.");
    const result = await db.$transaction(async tx => {
      const current = await tx.corporateProjectBudget.findFirst({ where: { id, organizationId }, include: { revisions: { where: { idempotencyKey } } } });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Project budget not found.");
      if (current.revisions.length) {
        const prior = current.revisions[0];
        const expectedSnapshot = { fiscalYear: data.fiscalYear, periodStart: data.periodStart.toISOString(), periodEnd: data.periodEnd.toISOString(), currency, totalMinor: data.totalMinor, status: "DRAFT" };
        if (prior.action !== "REVISE" || prior.reason !== data.reason || JSON.stringify(stableJson(prior.snapshot)) !== JSON.stringify(stableJson(expectedSnapshot))) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different project budget revision.");
        return tx.corporateProjectBudget.findUnique({ where: { id }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } });
      }
      if (current.status !== "DRAFT") throw new ApiError(409, "INVALID_PROJECT_BUDGET_STATE", "Only draft project budgets can be revised.");
      const nextVersion = current.version + 1;
      const changed = await tx.corporateProjectBudget.updateMany({ where: { id, organizationId, version: data.expectedVersion, status: "DRAFT" }, data: { fiscalYear: data.fiscalYear, periodStart: data.periodStart, periodEnd: data.periodEnd, totalMinor: BigInt(data.totalMinor), version: { increment: 1 } } });
      if (!changed.count) throw new ApiError(409, "VERSION_CONFLICT", "Project budget changed. Refresh before revising.");
      await tx.corporateProjectBudgetRevision.create({ data: { budgetId: id, version: nextVersion, action: "REVISE", totalMinor: BigInt(data.totalMinor), snapshot: { fiscalYear: data.fiscalYear, periodStart: data.periodStart.toISOString(), periodEnd: data.periodEnd.toISOString(), currency, totalMinor: data.totalMinor, status: "DRAFT" }, reason: data.reason, actorId: user.id, idempotencyKey } });
      return tx.corporateProjectBudget.findUnique({ where: { id }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } });
    });
    return { data: projectBudgetDto(result) };
  }
  if (write && resource === "project-budgets" && id && ["activate","close"].includes(action)) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot change project budget status.");
    const data = z.object({ expectedVersion: z.number().int().positive(), reason: z.string().trim().min(1).max(500) }).parse(await request.json());
    const key = request.headers.get("idempotency-key");
    if (!key) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(key);
    const nextStatus = action === "activate" ? "ACTIVE" : "CLOSED";
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const current = await tx.corporateProjectBudget.findFirst({ where: { id, organizationId }, include: { revisions: { where: { idempotencyKey } } } });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Project budget not found.");
      if (current.revisions.length) {
        const prior = current.revisions[0];
        if (prior.action !== action.toUpperCase() || prior.reason !== data.reason || prior.version !== data.expectedVersion + 1) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different lifecycle action.");
        return tx.corporateProjectBudget.findUnique({ where: { id }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } });
      }
      if (action === "activate" && current.status !== "DRAFT") throw new ApiError(409, "INVALID_PROJECT_BUDGET_STATE", "Only draft project budgets can be activated.");
      if (action === "close" && current.status !== "ACTIVE") throw new ApiError(409, "INVALID_PROJECT_BUDGET_STATE", "Only active project budgets can be closed.");
      if (action === "activate") {
        const project = await tx.corporateProject.findFirst({ where: { id: current.projectId, organizationId }, select: { status: true } });
        if (!project || ["COMPLETED", "CANCELLED"].includes(project.status)) throw new ApiError(409, "PROJECT_NOT_OPEN", "Only planned, active, or on-hold projects can activate a budget.");
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${current.projectId}))`;
        const overlap = await tx.corporateProjectBudget.findFirst({ where: { projectId: current.projectId, status: "ACTIVE", id: { not: id }, periodStart: { lte: current.periodEnd }, periodEnd: { gte: current.periodStart } }, select: { id: true } });
        if (overlap) throw new ApiError(409, "ACTIVE_PROJECT_BUDGET_OVERLAP", "An active project budget already overlaps this period.");
      }
      const changed = await tx.corporateProjectBudget.updateMany({ where: { id, organizationId, version: data.expectedVersion, status: current.status }, data: { status: nextStatus, version: { increment: 1 } } });
      if (!changed.count) throw new ApiError(409, "VERSION_CONFLICT", "Project budget changed. Refresh before continuing.");
      const nextVersion = current.version + 1;
      await tx.corporateProjectBudgetRevision.create({ data: { budgetId: id, version: nextVersion, action: action.toUpperCase(), totalMinor: current.totalMinor, snapshot: { fiscalYear: current.fiscalYear, periodStart: current.periodStart.toISOString(), periodEnd: current.periodEnd.toISOString(), currency: current.currency, totalMinor: minorDto(current.totalMinor), status: nextStatus }, reason: data.reason, actorId: user.id, idempotencyKey } });
      return tx.corporateProjectBudget.findUnique({ where: { id }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } });
    });
    return { data: projectBudgetDto(result) };
  }

  if (write && resource === "budgets" && !id) {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage budgets.");
    const rawKey = request.headers.get("idempotency-key");
    if (!rawKey) throw new ApiError(400, "INVALID_REQUEST", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(rawKey);
    const data = budgetPlanInput.parse(await request.json());
    if (data.periodEnd <= data.periodStart) throw new ApiError(400, "INVALID_PERIOD", "Budget period end must be after its start.");
    const allocationIds = data.allocations.map((a) => a.departmentId);
    if (new Set(allocationIds).size !== allocationIds.length) throw new ApiError(400, "DUPLICATE_ALLOCATION", "A department can appear only once in a budget.");
    const allocatedTotal = budgetAllocationTotal(data.allocations);
    if (allocatedTotal > BigInt(data.totalMinor)) throw new ApiError(400, "ALLOCATIONS_EXCEED_TOTAL", "Department allocations cannot exceed the total budget.");
    const ownedDepartments = await db.department.count({ where: { organizationId, id: { in: allocationIds } } });
    if (ownedDepartments !== allocationIds.length) throw new ApiError(404, "DEPARTMENT_NOT_FOUND", "One or more departments do not belong to this organization.");
    const allocations = [...data.allocations].sort((a,b) => a.departmentId.localeCompare(b.departmentId));
    const result = await db.$transaction(async (tx) => {
      const plan = await tx.budgetPlan.upsert({
        where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
        update: {},
        create: {
          organizationId, name: data.name, fiscalYear: data.fiscalYear,
          periodStart: data.periodStart, periodEnd: data.periodEnd,
          currency, totalMinor: BigInt(data.totalMinor), idempotencyKey, createdById: user.id,
        },
      });
      const existingRevision = await tx.budgetRevision.findUnique({
        where: { budgetPlanId_version: { budgetPlanId: plan.id, version: 1 } },
      });
      const expectedSnapshot = { name: data.name, fiscalYear: data.fiscalYear, periodStart: data.periodStart.toISOString(), periodEnd: data.periodEnd.toISOString(), currency, totalMinor: data.totalMinor, status: "DRAFT", allocations };
      const sameRequest = existingRevision?.action === "CREATE" &&
        JSON.stringify(stableJson(existingRevision.snapshot)) === JSON.stringify(stableJson(expectedSnapshot));
      if (existingRevision) {
        if (!sameRequest) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different budget.");
        return tx.budgetPlan.findUnique({ where: { id: plan.id }, include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } } });
      }
      await tx.budgetPlanAllocation.createMany({
        data: allocations.map((item) => ({ budgetPlanId: plan.id, departmentId: item.departmentId, allocatedMinor: BigInt(item.allocatedMinor) })),
      });
      await tx.budgetRevision.create({
        data: {
          budgetPlanId: plan.id, version: 1, totalMinor: BigInt(data.totalMinor),
          allocations,
          snapshot: { name: data.name, fiscalYear: data.fiscalYear, periodStart: data.periodStart.toISOString(), periodEnd: data.periodEnd.toISOString(), currency, totalMinor: data.totalMinor, status: "DRAFT", allocations },
          action: "CREATE", reason: "Initial budget plan", actorId: user.id, idempotencyKey,
        },
      });
      return tx.budgetPlan.findUnique({ where: { id: plan.id }, include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } } });
    });
    return { data: budgetPlanDto(result) };
  }

  if (write && resource === "budgets" && id && action === "revise") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot revise budgets.");
    const rawKey = request.headers.get("idempotency-key");
    if (!rawKey) throw new ApiError(400, "INVALID_REQUEST", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(rawKey);
    const data = budgetRevisionInput.parse(await request.json());
    if (data.periodEnd <= data.periodStart) throw new ApiError(400, "INVALID_PERIOD", "Budget period end must be after its start.");
    const allocations = [...data.allocations].sort((a,b) => a.departmentId.localeCompare(b.departmentId));
    if (new Set(allocations.map((a) => a.departmentId)).size !== allocations.length) throw new ApiError(400, "DUPLICATE_ALLOCATION", "A department can appear only once in a budget.");
    const allocatedTotal = budgetAllocationTotal(allocations);
    if (allocatedTotal > BigInt(data.totalMinor)) throw new ApiError(400, "ALLOCATIONS_EXCEED_TOTAL", "Department allocations cannot exceed the total budget.");
    const ownedDepartments = await db.department.count({ where: { organizationId, id: { in: allocations.map((a) => a.departmentId) } } });
    if (ownedDepartments !== allocations.length) throw new ApiError(404, "DEPARTMENT_NOT_FOUND", "One or more departments do not belong to this organization.");
    const result = await db.$transaction(async (tx) => {
      // Serialize every corporate budget lifecycle mutation within the organization.
      // Revision may change an active plan period, so it must share the activation/closure lock.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
      const current = await tx.budgetPlan.findFirst({
        where: { id, organizationId },
        include: { allocations: true, revisions: { where: { idempotencyKey } } },
      });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Budget plan not found.");
      if (current.revisions.length) {
        const prior = current.revisions[0];
        const expectedSnapshot = { name: data.name, fiscalYear: data.fiscalYear, periodStart: data.periodStart.toISOString(), periodEnd: data.periodEnd.toISOString(), currency, totalMinor: data.totalMinor, allocations };
        const priorSnapshot = { ...prior.snapshot };
        delete priorSnapshot.status;
        const same = prior.action === "REVISE" && prior.reason === data.reason && prior.version === data.expectedVersion + 1 &&
          JSON.stringify(stableJson(priorSnapshot)) === JSON.stringify(stableJson(expectedSnapshot));
        if (!same) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different budget revision.");
        return tx.budgetPlan.findUnique({ where: { id }, include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } } });
      }
      if (current.status === "CLOSED") throw new ApiError(409, "BUDGET_CLOSED", "Closed budgets cannot be revised.");
      const nextVersion = current.version + 1;
      const updated = await tx.budgetPlan.updateMany({
        where: { id, organizationId, version: data.expectedVersion, status: { in: ["DRAFT", "ACTIVE"] } },
        data: {
          name: data.name, fiscalYear: data.fiscalYear, periodStart: data.periodStart,
          periodEnd: data.periodEnd, totalMinor: BigInt(data.totalMinor), version: { increment: 1 },
        },
      });
      if (!updated.count) throw new ApiError(409, "VERSION_CONFLICT", "This budget changed or is closed. Refresh before revising.");
      await tx.budgetPlanAllocation.deleteMany({ where: { budgetPlanId: id } });
      if (allocations.length) await tx.budgetPlanAllocation.createMany({
        data: allocations.map((item) => ({ budgetPlanId: id, departmentId: item.departmentId, allocatedMinor: BigInt(item.allocatedMinor) })),
      });
      await tx.budgetRevision.create({
        data: {
          budgetPlanId: id, version: nextVersion, totalMinor: BigInt(data.totalMinor),
          allocations,
          snapshot: { name: data.name, fiscalYear: data.fiscalYear, periodStart: data.periodStart.toISOString(), periodEnd: data.periodEnd.toISOString(), currency, totalMinor: data.totalMinor, status: current.status, allocations },
          action: "REVISE", reason: data.reason, actorId: user.id, idempotencyKey,
        },
      });
      return tx.budgetPlan.findUnique({ where: { id }, include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } } });
    });
    return { data: budgetPlanDto(result) };
  }

  if (write && resource === "budgets" && id && action === "activate") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot activate budgets.");
    const body = z.object({ expectedVersion: z.number().int().positive(), reason: z.string().trim().min(1).max(500) }).parse(await request.json());
    const rawKey = request.headers.get("idempotency-key");
    if (!rawKey) throw new ApiError(400, "INVALID_REQUEST", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(rawKey);
    const result = await db.$transaction(async (tx) => {
      // Acquire the shared lifecycle lock before reading state. A preceding revision
      // may have changed this plan period while this activation was waiting.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
      const current = await tx.budgetPlan.findFirst({ where: { id, organizationId }, include: { allocations: true, revisions: { where: { idempotencyKey } } } });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Budget plan not found.");
      if (current.revisions.length) {
        const prior = current.revisions[0];
        if (prior.action !== "ACTIVATE" || prior.reason !== body.reason || prior.version !== body.expectedVersion + 1) {
          throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different budget action.");
        }
        return tx.budgetPlan.findUnique({ where: { id }, include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } } });
      }
      if (current.status !== "DRAFT") throw new ApiError(409, "INVALID_BUDGET_STATE", "Only draft budgets can be activated.");
      const overlappingActivePlan = await tx.budgetPlan.findFirst({
        where: {
          organizationId, id: { not: id }, status: "ACTIVE",
          periodStart: { lte: current.periodEnd },
          periodEnd: { gte: current.periodStart },
        },
        select: { id: true, name: true },
      });
      if (overlappingActivePlan) {
        throw new ApiError(409, "ACTIVE_BUDGET_PERIOD_OVERLAP", "Another active budget already covers part of this period. Close or revise it before activating this plan.");
      }
      const nextVersion = current.version + 1;
      const updated = await tx.budgetPlan.updateMany({
        where: { id, organizationId, version: body.expectedVersion, status: "DRAFT" },
        data: { status: "ACTIVE", version: { increment: 1 } },
      });
      if (!updated.count) throw new ApiError(409, "VERSION_CONFLICT", "This budget changed. Refresh before activating.");
      const allocations = current.allocations.map((a) => ({ departmentId: a.departmentId, allocatedMinor: minorDto(a.allocatedMinor) })).sort((a,b) => a.departmentId.localeCompare(b.departmentId));
      await tx.budgetRevision.create({
        data: {
          budgetPlanId: id, version: nextVersion, totalMinor: current.totalMinor,
          allocations,
          snapshot: { name: current.name, fiscalYear: current.fiscalYear, periodStart: current.periodStart.toISOString(), periodEnd: current.periodEnd.toISOString(), currency: current.currency, totalMinor: minorDto(current.totalMinor), status: "ACTIVE", allocations },
          action: "ACTIVATE", reason: body.reason, actorId: user.id, idempotencyKey,
        },
      });
      return tx.budgetPlan.findUnique({ where: { id }, include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } } });
    });
    return { data: budgetPlanDto(result) };
  }

  if (write && resource === "budgets" && id && action === "close") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot close budgets.");
    const body = z.object({ expectedVersion: z.number().int().positive(), reason: z.string().trim().min(1).max(500) }).parse(await request.json());
    const rawKey = request.headers.get("idempotency-key");
    if (!rawKey) throw new ApiError(400, "INVALID_REQUEST", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(rawKey);
    const result = await db.$transaction(async (tx) => {
      // Closing changes the active-period set and shares the same organization lock.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
      const current = await tx.budgetPlan.findFirst({
        where: { id, organizationId },
        include: { allocations: true, revisions: { where: { idempotencyKey } } },
      });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Budget plan not found.");
      if (current.revisions.length) {
        const prior = current.revisions[0];
        if (prior.action !== "CLOSE" || prior.reason !== body.reason || prior.version !== body.expectedVersion + 1) {
          throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different budget action.");
        }
        return tx.budgetPlan.findUnique({ where: { id }, include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } } });
      }
      if (current.status !== "ACTIVE") throw new ApiError(409, "INVALID_BUDGET_STATE", "Only active budgets can be closed.");
      const nextVersion = current.version + 1;
      const updated = await tx.budgetPlan.updateMany({
        where: { id, organizationId, version: body.expectedVersion, status: "ACTIVE" },
        data: { status: "CLOSED", version: { increment: 1 } },
      });
      if (!updated.count) throw new ApiError(409, "VERSION_CONFLICT", "This budget changed. Refresh before closing.");
      const allocations = current.allocations.map((a) => ({ departmentId: a.departmentId, allocatedMinor: minorDto(a.allocatedMinor) })).sort((a,b) => a.departmentId.localeCompare(b.departmentId));
      await tx.budgetRevision.create({
        data: {
          budgetPlanId: id, version: nextVersion, totalMinor: current.totalMinor, allocations,
          snapshot: { name: current.name, fiscalYear: current.fiscalYear, periodStart: current.periodStart.toISOString(), periodEnd: current.periodEnd.toISOString(), currency: current.currency, totalMinor: minorDto(current.totalMinor), allocations, status: "CLOSED" },
          action: "CLOSE", reason: body.reason, actorId: user.id, idempotencyKey,
        },
      });
      return tx.budgetPlan.findUnique({ where: { id }, include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } } });
    });
    return { data: budgetPlanDto(result) };
  }

  if (write && resource === "expenses" && !id) {
    if (!canSubmitExpenses(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot submit expenses.");
    const rawIdempotencyKey = request.headers.get("idempotency-key");
    if (!rawIdempotencyKey) throw new ApiError(400, "INVALID_REQUEST", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(rawIdempotencyKey);
    const data = expenseInput.parse(await request.json());
    const amountMinor = BigInt(data.amountMinor);
    const saved = await db.$transaction(async (tx) => {
      // Validate references and create the expense plus its immutable approval
      // snapshot atomically. A failed stage insert must never leave an expense
      // committed without the policy chain that governed its submission.
      if (!(await tx.department.findFirst({ where: { id: data.departmentId, organizationId }, select: { id: true } }))) {
        throw new ApiError(404, "NOT_FOUND", "Department not found.");
      }
      if (data.projectId) {
        const project = await tx.corporateProject.findFirst({ where: { id: data.projectId, organizationId, departmentId: data.departmentId }, select: { id: true, status: true } });
        if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "Project not found in the selected department and organization.");
        if (["COMPLETED","CANCELLED"].includes(project.status)) throw new ApiError(409, "PROJECT_NOT_OPEN", "Expenses cannot be assigned to a completed or cancelled project.");
      }
      if (data.vendorId) {
        const vendor = await tx.corporateVendor.findFirst({ where: { id: data.vendorId, organizationId }, select: { id: true, status: true } });
        if (!vendor) throw new ApiError(404, "VENDOR_NOT_FOUND", "Vendor not found in this organization.");
        if (vendor.status !== "ACTIVE") throw new ApiError(409, "VENDOR_NOT_ACTIVE", "Only active vendors can be assigned to new expenses.");
      }
      const [policy, approvalPolicy] = await Promise.all([
        tx.corporateExpensePolicy.findUnique({ where: { organizationId } }),
        tx.corporateApprovalPolicy.findUnique({ where: { organizationId }, include: { stages: { orderBy: { sequence: "asc" } } } }),
      ]);
      const policyFlags = evaluateExpensePolicy({ amountMinor, category: data.category }, policy);
      const expense = await tx.expense.upsert({
        where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
        update: {},
        create: { ...data, amountMinor, organizationId, idempotencyKey, currency, employeeId: user.id, policyVersion: policy?.version ?? 0, policyFlags },
      });
      const sameRequest =
        expense.employeeId === user.id &&
        expense.departmentId === data.departmentId &&
        (expense.projectId || null) === (data.projectId || null) &&
        (expense.vendorId || null) === (data.vendorId || null) &&
        expense.merchant === data.merchant &&
        expense.category === data.category &&
        expense.businessPurpose === data.businessPurpose &&
        expense.expenseDate.getTime() === data.expenseDate.getTime() &&
        expense.amountMinor === amountMinor &&
        expense.currency === currency;
      if (!sameRequest) {
        throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different expense.");
      }
      if (approvalPolicy?.stages?.length) {
        await tx.corporateExpenseApprovalStep.createMany({
          data: approvalPolicy.stages.map((stage) => ({
            organizationId, expenseId: expense.id, sequence: stage.sequence,
            requiredRole: stage.requiredRole, label: stage.label,
          })),
          skipDuplicates: true,
        });
      }
      return tx.expense.findFirst({
        where: { id: expense.id, organizationId },
        include: {
          department: true, employee: true,
          vendor: { select: { id: true, code: true, name: true, status: true } },
          approvalAssignments: { where: { status: "ACTIVE" }, include: { reviewer: { select: { id: true, name: true, email: true } } } },
          approvalSteps: { orderBy: { sequence: "asc" } },
        },
      });
    });
    return { data: expenseDto(saved) };
  }
  if (write && resource === "approvals" && id && (action === "assign" || action === "delegate")) {
    const data = assignmentInput.parse(await request.json());
    const key = data.idempotencyKey || request.headers.get("idempotency-key");
    if (!key) throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "An Idempotency-Key is required for reviewer assignment.");
    const idempotencyKey = text.parse(key);
    const expense = await db.expense.findFirst({ where: { id, organizationId }, select: { id: true, employeeId: true, status: true } });
    if (!expense) throw new ApiError(404, "NOT_FOUND", "Expense not found.");
    if (!OPEN.includes(expense.status)) throw new ApiError(409, "EXPENSE_NOT_OPEN", "Only open expenses can be assigned.");
    const isDelegation = action === "delegate";
    if (isDelegation) {
      const current = await db.corporateApprovalAssignment.findFirst({ where: { expenseId: id, organizationId, status: "ACTIVE" } });
      if (!current || current.reviewerId !== user.id) throw new ApiError(403, "NOT_ASSIGNED_REVIEWER", "Only the current assigned reviewer may delegate this approval.");
    } else if (!canManageDepartments(role)) {
      throw new ApiError(403, "FORBIDDEN", "Only organization finance administrators may assign reviewers.");
    }
    const reviewer = await db.organizationMember.findFirst({
      where: { organizationId, userId: data.reviewerId, status: "ACTIVE", role: { in: ["OWNER", "ADMIN", "FINANCE_MANAGER", "APPROVER"] } },
      select: { userId: true },
    });
    if (!reviewer) throw new ApiError(422, "INVALID_REVIEWER", "The selected reviewer must be an active approver or finance administrator in this organization.");
    if (reviewer.userId === expense.employeeId) throw new ApiError(422, "SELF_REVIEW_NOT_ALLOWED", "An expense submitter cannot review their own expense.");
    const assignment = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const previous = await tx.corporateApprovalAssignment.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } } });
      if (previous) {
        if (previous.expenseId !== id || previous.reviewerId !== reviewer.userId || previous.reason !== data.reason || previous.delegatedFromId !== (isDelegation ? user.id : null)) {
          throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different assignment.");
        }
        return previous;
      }
      const active = await tx.corporateApprovalAssignment.findFirst({ where: { expenseId: id, organizationId, status: "ACTIVE" } });
      if (isDelegation && (!active || active.reviewerId !== user.id)) throw new ApiError(409, "ASSIGNMENT_CHANGED", "The active reviewer changed. Refresh before delegating.");
      if (active) await tx.corporateApprovalAssignment.update({ where: { id: active.id }, data: { status: "REPLACED" } });
      const created = await tx.corporateApprovalAssignment.create({ data: {
        organizationId, expenseId: id, reviewerId: reviewer.userId, assignedById: user.id,
        delegatedFromId: isDelegation ? user.id : null, reason: data.reason, idempotencyKey,
      }, include: { reviewer: { select: { id: true, name: true, email: true } } } });
      if (created.status === "ACTIVE" && created.reviewerId !== user.id) {
        await enqueueCorporateNotification(tx, {
          organizationId, recipientId: created.reviewerId, recipientIsActive: true, actorId: user.id,
          type: isDelegation ? "approval_delegated" : "approval_assigned",
          title: isDelegation ? "Approval delegated to you" : "Approval assigned to you",
          body: `You have been assigned to review an expense (${id}). Reason: ${data.reason}`,
          resourceType: "expense", resourceId: id, dedupeKey: `assignment:${created.id}`,
        });
      }
      return created;
    });
    return { data: { id: assignment.id, expenseId: assignment.expenseId, reviewer: { userId: assignment.reviewerId, name: assignment.reviewer?.name || assignment.reviewer?.email || null }, status: assignment.status, delegatedFromId: assignment.delegatedFromId, reason: assignment.reason, createdAt: assignment.createdAt } };
  }
  if (write && resource === "expenses" && action === "review") {
    if (!canDecideExpenses(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot decide expenses.");
    const { expense, event } = await review(request, user, organizationId, id, role);
    return { data: expenseDto(expense), auditEventId: event.id, decidedAt: event.createdAt };
  }
  if (write && resource === "approvals" && action === "decision") {
    if (!canDecideExpenses(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot decide approvals.");
    const { expense, event } = await review(request, user, organizationId, id, role);
    return { data: approvalDto(expense), auditEventId: event.id, decidedAt: event.createdAt };
  }
  if (write) throw new ApiError(404, "NOT_FOUND", "Unknown endpoint.");

  if (resource === "overview" && !write) {
    const now = new Date();
    const fiscalStartMonth = Math.min(12, Math.max(1, Number(organization.fiscalYearStartMonth) || 1));
    const localParts = new Intl.DateTimeFormat("en-US", {
      timeZone: organization.timezone || "UTC", year: "numeric", month: "numeric",
    }).formatToParts(now);
    const localYear = Number(localParts.find((part) => part.type === "year")?.value);
    const localMonth = Number(localParts.find((part) => part.type === "month")?.value);
    const fiscalStartYear = localMonth >= fiscalStartMonth ? localYear : localYear - 1;
    const periodStart = new Date(Date.UTC(fiscalStartYear, fiscalStartMonth - 1, 1));
    const periodEnd = new Date(Date.UTC(fiscalStartYear + 1, fiscalStartMonth - 1, 1) - 1);
    const periodLabel = fiscalStartMonth === 1 ? String(fiscalStartYear) : `${fiscalStartYear}/${fiscalStartYear + 1}`;
    const rawRecentLimit = query.get("recentExpenseLimit");
    const recentLimit = rawRecentLimit === null ? 5 : Number(rawRecentLimit);
    if (!Number.isInteger(recentLimit) || recentLimit < 1 || recentLimit > 50 || (rawRecentLimit !== null && !/^\d+$/.test(rawRecentLimit))) {
      throw new ApiError(400, "INVALID_PAGE_SIZE", "recentExpenseLimit must be an integer between 1 and 50.");
    }
    const filter = query.get("expenseStatus") || "pending";
    const allowedStatuses = ["all", "pending", "in_review", "flagged", "approved", "rejected"];
    if (!allowedStatuses.includes(filter)) throw new ApiError(400, "INVALID_EXPENSE_STATUS", "The requested recent expense status is invalid.");
    const [departments, approvedByDepartment, pendingGroups, recentExpenses] = await Promise.all([
      db.department.findMany({ where: { organizationId }, orderBy: { name: "asc" } }),
      db.expense.groupBy({
        by: ["departmentId"],
        where: { organizationId, currency, status: "approved", expenseDate: { gte: periodStart, lte: periodEnd } },
        _sum: { amountMinor: true },
      }),
      db.expense.groupBy({
        by: ["status"],
        where: { organizationId, status: { in: ["pending", "in_review"] } },
        _count: { id: true },
      }),
      db.expense.findMany({
        where: { organizationId, ...(filter === "all" ? {} : { status: filter }) },
        select: {
          id: true, employeeId: true, category: true, createdAt: true, amountMinor: true, status: true,
          department: { select: { id: true, name: true } },
          employee: { select: { name: true, email: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: recentLimit,
      }),
    ]);
    const spendByDepartment = new Map(approvedByDepartment.map((group) => [group.departmentId, group._sum.amountMinor ?? 0n]));
    const totalSpentMinor = approvedByDepartment.reduce((total, group) => total + (group._sum.amountMinor ?? 0n), 0n);
    const pendingApprovalCount = pendingGroups.reduce((total, group) => total + group._count.id, 0);
    const totalBudget = sum(departments, "budgetMinor");
    const totalSpent = minorDto(totalSpentMinor);
    return {
      organizationId, generatedAt: new Date(),
      period: { label: periodLabel, startsAt: periodStart.toISOString(), endsAt: periodEnd.toISOString() },
      summary: {
        totalBudget: { amountMinor: totalBudget, currency },
        totalSpent: { amountMinor: totalSpent, currency },
        remainingBudget: { amountMinor: totalBudget - totalSpent, currency },
        utilizationPercent: pct(totalSpent, totalBudget),
        pendingApprovalCount,
      },
      departments: departments.map((department) => {
        const spentMinor = spendByDepartment.get(department.id) ?? 0n;
        const allocatedMinor = minorDto(department.budgetMinor);
        const spentAmount = minorDto(spentMinor);
        return {
          departmentId: department.id, name: department.name,
          allocatedBudget: { amountMinor: allocatedMinor, currency },
          spentAmount: { amountMinor: spentAmount, currency },
          utilizationPercent: pct(spentAmount, allocatedMinor),
        };
      }),
      recentExpenses: recentExpenses.map((expense) => ({
        expenseId: expense.id,
        employee: { userId: expense.employeeId, displayName: expense.employee?.name || expense.employee?.email || "Workspace member" },
        department: { departmentId: expense.department.id, name: expense.department.name },
        category: expense.category, submittedAt: expense.createdAt,
        amount: { amountMinor: minorDto(expense.amountMinor), currency }, status: expense.status,
      })),
    };
  }

  let departments = [];
  let expenses = [];
  let expenseSummaryGroups = [];
  let expensePage = { nextCursor: null, total: 0 };
  const isExpenseList = resource === "expenses" || resource === "approvals";
  if (isExpenseList || resource === "departments") {
    const rawLimit = query.get("limit");
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    if (isExpenseList && (!Number.isInteger(limit) || limit < 1 || limit > 100 || (rawLimit !== null && !/^\d+$/.test(rawLimit)))) {
      throw new ApiError(400, "INVALID_PAGE_SIZE", "Page size must be an integer between 1 and 100.");
    }
    const cursor = query.get("cursor");
    if (isExpenseList && cursor && (cursor.length > 200 || !/^[A-Za-z0-9_-]+$/.test(cursor))) {
      throw new ApiError(400, "INVALID_CURSOR", "The pagination cursor is invalid.");
    }
    const listWhere = { ...where };
    if (isExpenseList && query.get("departmentId")) listWhere.departmentId = query.get("departmentId");
    if (isExpenseList && status && status !== "all") {
      if (resource === "approvals" && status === "pending") listWhere.status = { in: ["pending", "in_review"] };
      else if (resource === "approvals" && status === "changes_requested") listWhere.status = "flagged";
      else listWhere.status = status;
    }
    if (isExpenseList && q) {
      listWhere.OR = [
        ...["id", "merchant", "category", "businessPurpose"].map((field) => ({ [field]: { contains: q, mode: "insensitive" } })),
        { department: { is: { name: { contains: q, mode: "insensitive" } } } },
      ];
    }
    const cursorRecord = isExpenseList && cursor
      ? await db.expense.findFirst({ where: { id: cursor, organizationId }, select: { id: true } })
      : null;
    if (isExpenseList && cursor && !cursorRecord) {
      throw new ApiError(400, "INVALID_CURSOR", "The pagination cursor does not identify an expense in this organization.");
    }
    const expenseQuery = isExpenseList
      ? db.expense.findMany({
          where: listWhere,
          include: { department: true, employee: true, vendor: { select: { id: true, code: true, name: true, status: true } }, receipt: { select: { id: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true } }, approvalAssignments: { where: { status: "ACTIVE" }, include: { reviewer: { select: { id: true, name: true, email: true } } } }, approvalSteps: { orderBy: { sequence: "asc" } } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          ...(cursorRecord ? { cursor: { id: cursorRecord.id }, skip: 1 } : {}),
        })
      : Promise.resolve([]);
    const summaryQuery = isExpenseList
      ? db.expense.groupBy({ by: ["status"], where: listWhere, _sum: { amountMinor: true }, _count: { id: true } })
      : Promise.resolve([]);
    [departments, expenses, expenseSummaryGroups] = await Promise.all([
      resource === "departments" ? db.department.findMany({ where, orderBy: { name: "asc" }, take: 100 }) : Promise.resolve([]),
      expenseQuery,
      summaryQuery,
    ]);
    if (isExpenseList) {
      const hasMore = expenses.length > limit;
      if (hasMore) expenses = expenses.slice(0, limit);
      const total = expenseSummaryGroups.reduce((count, group) => count + group._count.id, 0);
      expensePage = { nextCursor: hasMore ? expenses[expenses.length - 1]?.id ?? null : null, total };
    }
  }
  const meta = { currency, asOf: new Date() };
  const page = (value) => value;
  const matches = (e, shown) =>
    (!status || status === "all" || (resource === "approvals" && status === "pending" ? ["pending", "in_review"].includes(e.status) : resource === "approvals" && status === "changes_requested" ? e.status === "flagged" : shown === status)) &&
    (!query.get("departmentId") || e.departmentId === query.get("departmentId")) &&
    (!q || `${e.id} ${e.merchant} ${e.category} ${e.businessPurpose} ${e.department.name}`.toLowerCase().includes(q));

  if (resource === "approvals" && id && action === "assignments" && !write) {
    const expense = await db.expense.findFirst({ where: { id, organizationId }, select: { id: true } });
    if (!expense) throw new ApiError(404, "NOT_FOUND", "Approval not found.");
    const assignments = await db.corporateApprovalAssignment.findMany({
      where: { expenseId: id, organizationId },
      include: {
        reviewer: { select: { id: true, name: true, email: true } },
        assignedBy: { select: { id: true, name: true, email: true } },
        delegatedFrom: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: "asc" }, take: 100,
    });
    return { data: assignments.map((a) => ({
      id: a.id, status: a.status, reason: a.reason, createdAt: a.createdAt,
      reviewer: { userId: a.reviewerId, name: a.reviewer.name || a.reviewer.email },
      assignedBy: { userId: a.assignedById, name: a.assignedBy.name || a.assignedBy.email },
      delegatedFrom: a.delegatedFrom ? { userId: a.delegatedFrom.id, name: a.delegatedFrom.name || a.delegatedFrom.email } : null,
    })) };
  }


  if (resource === "vendors") {
    const status = query.get("status");
    const category = query.get("category");
    const vendorWhere = { organizationId, ...(id ? { id } : {}), ...(status ? { status: z.enum(["ACTIVE","INACTIVE","UNDER_REVIEW","BLOCKED"]).parse(status) } : {}), ...(category ? { category } : {}) };
    const vendors = await db.corporateVendor.findMany({
      where: vendorWhere, orderBy: [{ name: "asc" }], take: 100,
      ...(id ? { include: { events: { orderBy: { version: "desc" }, take: 100 }, _count: { select: { expenses: true } } } } : {}),
    });
    if (id && !vendors.length) throw new ApiError(404, "NOT_FOUND", "Vendor not found.");
    if (id) return { data: { ...corporateVendorDto(vendors[0]), expenseCount: vendors[0]._count.expenses, events: vendors[0].events.map(event => ({ version: event.version, action: event.action, reason: event.reason, actorId: event.actorId, snapshot: event.snapshot, createdAt: event.createdAt })) } };
    return { data: vendors.map(corporateVendorDto), meta };
  }

  if (resource === "projects") {
    const projectWhere = { organizationId, ...(id ? { id } : {}), ...(query.get("status") ? { status: z.enum(["PLANNED", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"]).parse(query.get("status")) } : {}) };
    const projects = await db.corporateProject.findMany({ where: projectWhere, include: { department: true, owner: true, budgets: { orderBy: { fiscalYear: "desc" }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } } }, orderBy: [{ updatedAt: "desc" }], take: 100 });
    if (id && !projects.length) throw new ApiError(404, "NOT_FOUND", "Project not found.");
    const hydrated = await Promise.all(projects.map(async project => ({
      ...project,
      budgets: await Promise.all((project.budgets || []).map(async budget => ({
        ...budget, performance: await loadProjectBudgetUsage(budget),
      }))),
    })));
    return id ? { data: corporateProjectDto(hydrated[0]) } : { data: hydrated.map(corporateProjectDto), meta };
  }
  if (resource === "project-budgets") {
    const budgets = await db.corporateProjectBudget.findMany({ where: { organizationId, ...(id ? { id } : {}), ...(query.get("projectId") ? { projectId: query.get("projectId") } : {}) }, include: { revisions: { orderBy: { version: "desc" }, ...(id ? { take: 100 } : { take: 1 }) } }, orderBy: [{ fiscalYear: "desc" }, { createdAt: "desc" }], take: 100 });
    if (id && !budgets.length) throw new ApiError(404, "NOT_FOUND", "Project budget not found.");
    const data = await Promise.all(budgets.map(async b => projectBudgetDto({ ...b, performance: await loadProjectBudgetUsage(b) })));
    if (id) return { data: data[0], revisions: budgets[0].revisions.map(revision => ({ version: revision.version, action: revision.action, totalMinor: minorDto(revision.totalMinor), snapshot: revision.snapshot, reason: revision.reason, actorId: revision.actorId, createdAt: revision.createdAt })) };
    return { data, meta };
  }

  if (resource === "budgets" && id) {
    const plan = await db.budgetPlan.findFirst({
      where: { id, organizationId },
      include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 100 } },
    });
    if (!plan) throw new ApiError(404, "NOT_FOUND", "Budget plan not found.");
    const performance = await loadBudgetUsage(plan);
    return { data: { ...budgetPlanDto({ ...plan, revisions: plan.revisions.slice(0,1), performance }), revisions: plan.revisions.map((revision) => ({
      version: revision.version, action: revision.action, totalMinor: minorDto(revision.totalMinor), allocations: revision.allocations,
      snapshot: revision.snapshot, reason: revision.reason, actorId: revision.actorId, createdAt: revision.createdAt,
    })) } };
  }
  if (resource === "budgets") {
    const plans = await db.budgetPlan.findMany({
      where: { organizationId },
      include: { allocations: { include: { department: true } }, revisions: { orderBy: { version: "desc" }, take: 1 } },
      orderBy: [{ fiscalYear: "desc" }, { createdAt: "desc" }], take: 100,
    });
    const data = await Promise.all(plans.map(async (plan) => {
      const performance = await loadBudgetUsage(plan);
      return budgetPlanDto({ ...plan, performance });
    }));
    return { data, meta };
  }

  if (resource === "departments") {
    return { data: departments.map((d) => ({ ...d, budgetMinor: minorDto(d.budgetMinor) })), meta };
  }
  if (resource === "expenses") {
    const list = expenses.filter((e) => matches(e, e.status));
    const countFor = (statuses) => expenseSummaryGroups
      .filter((group) => statuses.includes(group.status))
      .reduce((total, group) => total + group._count.id, 0);
    const amountFor = (statuses) => expenseSummaryGroups
      .filter((group) => statuses.includes(group.status))
      .reduce((total, group) => total + (group._sum.amountMinor ?? 0n), 0n);
    const submitted = amountFor(expenseSummaryGroups.map((group) => group.status));
    if (submitted > BigInt(Number.MAX_SAFE_INTEGER)) throw new ApiError(422, "AMOUNT_OUT_OF_RANGE", "The requested aggregate exceeds the supported integer money range.");
    return {
      data: list.map(expenseDto), page: page(expensePage), meta,
      summary: {
        submittedMinor: Number(submitted),
        pendingCount: countFor(["pending", "in_review"]),
        approvedCount: countFor(["approved"]),
        flaggedCount: countFor(["flagged"]),
      },
    };
  }
  if (resource === "approvals") {
    const all = expenses.map((e) => approvalDto(e));
    const list = all.filter((a, i) => matches(expenses[i], a.status));
    const pendingCount = expenseSummaryGroups.filter((group) => ["pending", "in_review"].includes(group.status)).reduce((total, group) => total + group._count.id, 0);
    const pendingAmount = expenseSummaryGroups.filter((group) => ["pending", "in_review"].includes(group.status)).reduce((total, group) => total + (group._sum.amountMinor ?? 0n), 0n);
    if (pendingAmount > BigInt(Number.MAX_SAFE_INTEGER)) throw new ApiError(422, "AMOUNT_OUT_OF_RANGE", "The requested aggregate exceeds the supported integer money range.");
    return {
      data: list, page: page(expensePage), meta: { generatedAt: new Date() },
      summary: {
        pendingCount,
        pendingAmount: { amountMinor: minorDto(pendingAmount), currency },
        approvedCount: expenseSummaryGroups.filter((group) => group.status === "approved").reduce((total, group) => total + group._count.id, 0),
        flaggedPendingCount: expenseSummaryGroups.filter((group) => group.status === "flagged").reduce((total, group) => total + group._count.id, 0),
      },
    };
  }
  throw new ApiError(404, "NOT_FOUND", "Unknown endpoint.");
}

async function handle(request, context) {
  try {
    const { path = [] } = await context.params;
    const result = await route(request, path);
    return result instanceof Response ? result : reply(result, 200, request);
  } catch (error) {
    if (error instanceof ApiError) return reply({ error: { code: error.code, message: error.message } }, error.status, request);
    if (error instanceof UnauthorizedError) return reply({ error: { code: "UNAUTHENTICATED", message: error.message } }, 401, request);
    const invalid = error instanceof z.ZodError;
    const safe = toSafeError(error, "corporate-api");
    return reply(
      { error: { code: invalid ? "INVALID_REQUEST" : safe.code || "INTERNAL_ERROR", message: safe.message } },
      invalid ? 400 : safe.status || 500,
      request,
    );
  }
}

export const GET = handle;
export const POST = handle;
export const OPTIONS = (request) => new Response(null, { status: 204, headers: corsHeaders(request) });
