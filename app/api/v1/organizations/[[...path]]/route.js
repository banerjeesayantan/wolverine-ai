import { z } from "zod";
import { db } from "@/lib/prisma";
import { requireApiUser } from "@/lib/auth/require-api-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { toSafeError, UnauthorizedError } from "@/lib/errors";
import { canManageDepartments, canSubmitExpenses, canDecideExpenses } from "@/lib/corporate/permissions";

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
  departmentId: text, merchant: text, category: text, businessPurpose: text,
  expenseDate: z.coerce.date(), amountMinor: minor,
});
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

function expenseDto(e) {
  const { idempotencyKey, department, employee, events, ...rest } = e;
  return {
    ...rest,
    employeeId: e.employeeId,
    amountMinor: Number(e.amountMinor),
    receipt: { state: "missing", fileId: null, fileName: null, contentType: null, sizeBytes: null },
    policyFlags: [],
  };
}

function approvalDto(e) {
  return {
    id: e.id, organizationId: e.organizationId, type: "expense", title: e.merchant,
    requester: { userId: e.employeeId, displayName: e.employee?.name || e.employee?.email || "Workspace member" },
    departmentId: e.departmentId, departmentName: e.department.name, assignedReviewer: null,
    amount: { amountMinor: Number(e.amountMinor), currency: e.currency },
    businessPurpose: e.businessPurpose, submittedAt: e.createdAt,
    status: e.status === "flagged" ? "changes_requested" : e.status === "in_review" ? "pending" : e.status,
    priority: "normal", flags: [], checklist: [],
    relatedResource: { type: "expense", id: e.id },
    version: e.version, createdAt: e.createdAt, updatedAt: e.updatedAt,
  };
}

async function review(request, user, organizationId, expenseId) {
  const body = reviewInput.parse(await request.json());
  const rawKey = body.idempotencyKey || request.headers.get("idempotency-key");
  const key = rawKey ? text.parse(rawKey) : null;
  const version = body.expectedVersion ?? body.version;
  if (!key || version === undefined) throw new ApiError(400, "INVALID_DECISION", "Version and idempotency key are required.");
  const where = { id: expenseId, organizationId };
  const include = { department: true, employee: true };
  return db.$transaction(async (tx) => {
    if (!(await tx.expense.findFirst({ where }))) throw new ApiError(404, "NOT_FOUND", "Expense not found.");
    let event = await tx.expenseEvent.findUnique({ where: { expenseId_idempotencyKey: { expenseId, idempotencyKey: key } } });
    if (event && (event.decision !== body.decision || event.reason !== body.reason)) {
      throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different decision.");
    }
    if (!event) {
      const { count } = await tx.expense.updateMany({
        where: { ...where, version, status: { in: OPEN } },
        data: { status: NEXT_STATUS[body.decision], version: { increment: 1 } },
      });
      if (!count) throw new ApiError(409, "VERSION_CONFLICT", "This record changed. Refresh and try again.");
      event = await tx.expenseEvent.create({ data: { expenseId, actorId: user.id, decision: body.decision, reason: body.reason, idempotencyKey: key } });
    }
    const expense = await tx.expense.findFirst({ where, include });
    return { expense, event };
  });
}

async function route(request, path) {
  const { user, clerkUserId } = await requireApiUser(request);
  const write = request.method === "POST";
  if (write) await enforceRateLimit(clerkUserId);

  // Preserve the legacy owner workspace while recording explicit membership for every access.
  const legacyOrganization = await db.organization.upsert({
    where: { ownerId: user.id },
    update: {},
    create: { ownerId: user.id, name: `${user.name || "My"} workspace`, currency: user.baseCurrency },
  });
  await db.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: legacyOrganization.id, userId: user.id } },
    update: { role: "OWNER", status: "ACTIVE" },
    create: { organizationId: legacyOrganization.id, userId: user.id, role: "OWNER", status: "ACTIVE" },
  });

  const memberships = await db.organizationMember.findMany({
    where: { userId: user.id, status: "ACTIVE" },
    include: { organization: true },
    orderBy: { createdAt: "asc" },
  });
  const [organizationId, resource, id, action] = path;
  if (!organizationId) {
    return { data: memberships.map(({ organization: org, role }) => ({ id: org.id, name: org.name, currency: org.currency, role })) };
  }
  const membership = memberships.find((item) => item.organizationId === organizationId);
  if (!membership) throw new ApiError(403, "FORBIDDEN", "You do not have access to this organization.");
  const organization = membership.organization;
  const role = membership.role;

  const where = { organizationId };
  const currency = organization.currency;
  const query = new URL(request.url).searchParams;

  if (write && resource === "departments") {
    if (!canManageDepartments(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot manage department allocations.");
    const data = departmentInput.parse(await request.json());
    const saved = await db.department.upsert({
      where: { organizationId_name: { organizationId, name: data.name } },
      update: { budgetMinor: BigInt(data.budgetMinor) },
      create: { ...data, budgetMinor: BigInt(data.budgetMinor), organizationId },
    });
    return { data: { ...saved, budgetMinor: Number(saved.budgetMinor) } };
  }
  if (write && resource === "expenses" && !id) {
    if (!canSubmitExpenses(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot submit expenses.");
    const rawIdempotencyKey = request.headers.get("idempotency-key");
    if (!rawIdempotencyKey) throw new ApiError(400, "INVALID_REQUEST", "Idempotency-Key header is required.");
    const idempotencyKey = text.parse(rawIdempotencyKey);
    const data = expenseInput.parse(await request.json());
    if (!(await db.department.findFirst({ where: { id: data.departmentId, organizationId } }))) {
      throw new ApiError(404, "NOT_FOUND", "Department not found.");
    }
    const amountMinor = BigInt(data.amountMinor);
    const saved = await db.expense.upsert({
      where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
      update: {},
      create: { ...data, amountMinor, organizationId, idempotencyKey, currency, employeeId: user.id },
    });
    const sameRequest =
      saved.employeeId === user.id &&
      saved.departmentId === data.departmentId &&
      saved.merchant === data.merchant &&
      saved.category === data.category &&
      saved.businessPurpose === data.businessPurpose &&
      saved.expenseDate.getTime() === data.expenseDate.getTime() &&
      saved.amountMinor === amountMinor &&
      saved.currency === currency;
    if (!sameRequest) {
      throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was already used for a different expense.");
    }
    return { data: expenseDto(saved) };
  }
  if (write && resource === "expenses" && action === "review") {
    if (!canDecideExpenses(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot decide expenses.");
    const { expense, event } = await review(request, user, organizationId, id);
    return { data: expenseDto(expense), auditEventId: event.id, decidedAt: event.createdAt };
  }
  if (write && resource === "approvals" && action === "decision") {
    if (!canDecideExpenses(role)) throw new ApiError(403, "FORBIDDEN", "Your organization role cannot decide approvals.");
    const { expense, event } = await review(request, user, organizationId, id);
    return { data: approvalDto(expense), auditEventId: event.id, decidedAt: event.createdAt };
  }
  if (write) throw new ApiError(404, "NOT_FOUND", "Unknown endpoint.");

  const [departments, expenses] = await Promise.all([
    db.department.findMany({ where, orderBy: { name: "asc" } }),
    db.expense.findMany({ where, include: { department: true, employee: true }, orderBy: { createdAt: "desc" } }),
  ]);
  const meta = { currency, asOf: new Date() };
  const page = (list) => ({ nextCursor: null, total: list.length });
  const q = query.get("q")?.toLowerCase();
  const status = query.get("status");
  const matches = (e, shown) =>
    (!status || status === "all" || shown === status) &&
    (!query.get("departmentId") || e.departmentId === query.get("departmentId")) &&
    (!q || `${e.id} ${e.merchant} ${e.category} ${e.businessPurpose} ${e.department.name}`.toLowerCase().includes(q));

  if (resource === "departments") {
    return { data: departments.map((d) => ({ ...d, budgetMinor: Number(d.budgetMinor) })), meta };
  }
  if (resource === "expenses") {
    const list = expenses.filter((e) => matches(e, e.status));
    return {
      data: list.map(expenseDto), page: page(list), meta,
      summary: {
        submittedMinor: sum(expenses),
        pendingCount: expenses.filter((e) => e.status === "pending").length,
        approvedCount: expenses.filter((e) => e.status === "approved").length,
        flaggedCount: expenses.filter((e) => e.status === "flagged").length,
      },
    };
  }
  if (resource === "approvals") {
    const all = expenses.map((e) => approvalDto(e));
    const list = all.filter((a, i) => matches(expenses[i], a.status));
    const pending = expenses.filter((e) => ["pending", "in_review"].includes(e.status));
    return {
      data: list, page: page(list), meta: { generatedAt: new Date() },
      summary: {
        pendingCount: pending.length,
        pendingAmount: { amountMinor: sum(pending), currency },
        approvedCount: expenses.filter((e) => e.status === "approved").length,
        flaggedPendingCount: expenses.filter((e) => e.status === "flagged").length,
      },
    };
  }
  if (resource === "overview") {
    const now = new Date();
    const fiscalStartMonth = Math.min(12, Math.max(1, Number(organization.fiscalYearStartMonth) || 1));
    const currentYear = now.getUTCFullYear();
    const fiscalStartYear = now.getUTCMonth() + 1 >= fiscalStartMonth ? currentYear : currentYear - 1;
    const periodStart = new Date(Date.UTC(fiscalStartYear, fiscalStartMonth - 1, 1));
    const periodEnd = new Date(Date.UTC(fiscalStartYear + 1, fiscalStartMonth - 1, 1) - 1);
    const periodLabel = fiscalStartMonth === 1 ? String(fiscalStartYear) : `${fiscalStartYear}/${fiscalStartYear + 1}`;
    const approved = expenses.filter((e) =>
      e.status === "approved" && e.expenseDate >= periodStart && e.expenseDate <= periodEnd
    );
    const total = sum(departments, "budgetMinor");
    const spent = sum(approved);
    const money = (amountMinor) => ({ amountMinor, currency });
    const filter = query.get("expenseStatus") || "pending";
    const limit = Math.min(50, Math.max(1, Number(query.get("recentExpenseLimit")) || 5));
    return {
      organizationId, generatedAt: meta.asOf,
      period: { label: periodLabel, startsAt: periodStart.toISOString(), endsAt: periodEnd.toISOString() },
      summary: {
        totalBudget: money(total), totalSpent: money(spent), remainingBudget: money(total - spent),
        utilizationPercent: pct(spent, total),
        pendingApprovalCount: expenses.filter((e) => ["pending", "in_review"].includes(e.status)).length,
      },
      departments: departments.map((d) => {
        const used = sum(approved.filter((e) => e.departmentId === d.id));
        return { departmentId: d.id, name: d.name, allocatedBudget: money(Number(d.budgetMinor)), spentAmount: money(used), utilizationPercent: pct(used, Number(d.budgetMinor)) };
      }),
      recentExpenses: expenses.filter((e) => filter === "all" || e.status === filter).slice(0, limit).map((e) => ({
        expenseId: e.id, employee: { userId: e.employeeId, displayName: e.employee?.name || e.employee?.email || "Workspace member" },
        department: { departmentId: e.departmentId, name: e.department.name },
        category: e.category, submittedAt: e.createdAt, amount: money(Number(e.amountMinor)), status: e.status,
      })),
    };
  }
  throw new ApiError(404, "NOT_FOUND", "Unknown endpoint.");
}

async function handle(request, context) {
  try {
    const { path = [] } = await context.params;
    return reply(await route(request, path), 200, request);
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
