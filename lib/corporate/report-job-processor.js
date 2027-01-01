import { createHash, randomUUID } from "node:crypto";
import { persistCorporateReportSnapshot } from "@/lib/corporate/report-snapshot-service";
import { toCsv } from "@/lib/corporate/csv";

const MAX_SCHEDULE_SCAN = 25;
const MAX_JOB_BATCH = 10;
const MAX_JOB_ATTEMPTS = 5;
const LEASE_MS = 2 * 60 * 1000;
const REPORT_KEYS = new Set(["overview", "department-spend", "project-spend", "vendor-spend", "category-spend"]);

function zonedParts(date, timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map(({ type, value }) => [type, Number(value)]));
}
function localDateString(parts) {
  return `${parts.year}-${String(parts.month).padStart(2,"0")}-${String(parts.day).padStart(2,"0")}`;
}
function addLocalDays(parts, days) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}
function localDateTimeToUtc(parts, timezone, hour, minute) {
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute);
  let guess = target;
  for (let i = 0; i < 4; i += 1) {
    const actual = zonedParts(new Date(guess), timezone);
    const represented = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    const delta = target - represented;
    if (!delta) break;
    guess += delta;
  }
  return new Date(guess);
}
export function nextCorporateReportRun(schedule, after = new Date()) {
  const timezone = schedule.timezone;
  const localNow = zonedParts(after, timezone);
  let candidate = { year: localNow.year, month: localNow.month, day: localNow.day };
  let next = localDateTimeToUtc(candidate, timezone, schedule.hour, schedule.minute);
  if (next <= after) {
    if (schedule.frequency === "DAILY") candidate = addLocalDays(candidate, 1);
    else if (schedule.frequency === "WEEKLY") {
      const weekday = new Date(Date.UTC(candidate.year, candidate.month - 1, candidate.day)).getUTCDay();
      let delta = (schedule.weekday - weekday + 7) % 7;
      if (delta === 0) delta = 7;
      candidate = addLocalDays(candidate, delta);
    } else {
      const targetDay = Math.min(schedule.dayOfMonth, new Date(Date.UTC(candidate.year, candidate.month, 0)).getUTCDate());
      if (candidate.day < targetDay) {
        candidate = { ...candidate, day: targetDay };
      } else {
        const nextMonth = new Date(Date.UTC(candidate.year, candidate.month, 1));
        const year = nextMonth.getUTCFullYear(), month = nextMonth.getUTCMonth() + 1;
        const day = Math.min(schedule.dayOfMonth, new Date(Date.UTC(year, month, 0)).getUTCDate());
        candidate = { year, month, day };
      }
    }
    next = localDateTimeToUtc(candidate, timezone, schedule.hour, schedule.minute);
    if (next <= after && schedule.frequency === "MONTHLY") {
      const nextMonth = new Date(Date.UTC(candidate.year, candidate.month, 1));
      const year = nextMonth.getUTCFullYear(), month = nextMonth.getUTCMonth() + 1;
      const day = Math.min(schedule.dayOfMonth, new Date(Date.UTC(year, month, 0)).getUTCDate());
      next = localDateTimeToUtc({ year, month, day }, timezone, schedule.hour, schedule.minute);
    }
  }
  return next;
}
function previousPeriod(schedule, scheduledAt) {
  const local = zonedParts(scheduledAt, schedule.timezone);
  let start, end;
  if (schedule.frequency === "DAILY") {
    end = addLocalDays(local, -1); start = end;
  } else if (schedule.frequency === "WEEKLY") {
    const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
    end = addLocalDays(local, -((weekday - schedule.weekday + 7) % 7 || 7));
    start = addLocalDays(end, -6);
  } else {
    const first = { year: local.year, month: local.month, day: 1 };
    const previousMonth = new Date(Date.UTC(first.year, first.month - 2, 1));
    start = { year: previousMonth.getUTCFullYear(), month: previousMonth.getUTCMonth() + 1, day: 1 };
    end = addLocalDays(first, -1);
  }
  const nextDay = addLocalDays(end, 1);
  return {
    from: localDateString(start),
    to: localDateString(end),
    periodStart: localDateTimeToUtc(start, schedule.timezone, 0, 0),
    periodEnd: localDateTimeToUtc(nextDay, schedule.timezone, 0, 0),
  };
}

export async function enqueueDueCorporateReportJobs(database, now = new Date()) {
  const due = await database.corporateReportSchedule.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
    take: MAX_SCHEDULE_SCAN,
  });
  let enqueued = 0, skipped = 0;
  for (const schedule of due) {
    const scheduledAt = schedule.nextRunAt;
    const nextRunAt = nextCorporateReportRun(schedule, now);
    const period = previousPeriod(schedule, scheduledAt);
    const outcome = await database.$transaction(async (tx) => {
      const claimed = await tx.corporateReportSchedule.updateMany({
        where: { id: schedule.id, enabled: true, nextRunAt: scheduledAt, version: schedule.version },
        data: { nextRunAt, lastRunAt: scheduledAt, version: { increment: 1 } },
      });
      if (!claimed.count) return false;
      await tx.corporateReportJob.createMany({
        data: [{
          organizationId: schedule.organizationId,
          scheduleId: schedule.id,
          requestedById: schedule.createdById,
          type: "SNAPSHOT",
          reportKey: schedule.reportKey,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          availableAt: now,
          idempotencyKey: `schedule:${schedule.id}:${scheduledAt.toISOString()}`,
        }],
        skipDuplicates: true,
      });
      return true;
    });
    if (outcome) enqueued += 1; else skipped += 1;
  }
  return { scanned: due.length, enqueued, skipped };
}

async function buildReportPayload(database, job) {
  const organization = await database.organization.findUnique({
    where: { id: job.organizationId },
    select: { id: true, currency: true },
  });
  if (!organization) throw new Error("ORGANIZATION_NOT_FOUND");
  const currency = organization.currency;
  const where = {
    organizationId: job.organizationId,
    currency,
    expenseDate: { gte: job.periodStart, lt: job.periodEnd },
  };
  const groupedByStatus = await database.expense.groupBy({
    by: ["status"], where,
    _sum: { amountMinor: true }, _count: { _all: true },
  });
  const totals = { actual: 0n, committed: 0n, rejected: 0n, other: 0n };
  const counts = { approved: 0, pending: 0, inReview: 0, flagged: 0, rejected: 0, other: 0 };
  for (const row of groupedByStatus) {
    const amount = BigInt(row._sum.amountMinor || 0);
    if (row.status === "approved") { totals.actual += amount; counts.approved += row._count._all; }
    else if (["pending", "in_review", "flagged"].includes(row.status)) {
      totals.committed += amount;
      if (row.status === "pending") counts.pending += row._count._all;
      else if (row.status === "in_review") counts.inReview += row._count._all;
      else counts.flagged += row._count._all;
    } else if (row.status === "rejected") { totals.rejected += amount; counts.rejected += row._count._all; }
    else { totals.other += amount; counts.other += row._count._all; }
  }
  const timezone = job.schedule?.timezone || "UTC";
  const from = localDateString(zonedParts(job.periodStart, timezone));
  const to = localDateString(zonedParts(new Date(job.periodEnd.getTime() - 1), timezone));
  const meta = { organizationId: job.organizationId, currency, period: { from, to, timezone, startsAt: job.periodStart.toISOString(), endsAt: new Date(job.periodEnd.getTime()-1).toISOString() }, generatedAt: new Date().toISOString() };
  const money = (amount) => ({ amountMinor: amount.toString(), currency });
  if (job.reportKey === "overview") return {
    ...meta,
    totals: { actual: money(totals.actual), committed: money(totals.committed), rejected: money(totals.rejected), other: money(totals.other) },
    counts: { ...counts, total: Object.values(counts).reduce((sum, count) => sum + count, 0) },
    definitions: { actual: "Approved expenses.", committed: "Pending, in-review, and flagged expenses.", rejected: "Rejected expenses; excluded from actual and committed spend.", currency: "Organization base currency; no FX conversion is applied." },
  };
  const field = job.reportKey === "department-spend" ? "departmentId" : job.reportKey === "project-spend" ? "projectId" : job.reportKey === "vendor-spend" ? "vendorId" : "category";
  const rows = await database.expense.groupBy({
    by: [field, "status"],
    where: job.reportKey === "project-spend" || job.reportKey === "vendor-spend" ? { ...where, [field]: { not: null } } : where,
    _sum: { amountMinor: true }, _count: { _all: true },
  });
  const keys = [...new Set(rows.map((row) => row[field]).filter((key) => key !== null))];
  let labels = new Map();
  if (job.reportKey === "department-spend" && keys.length) {
    const values = await database.department.findMany({ where: { organizationId: job.organizationId, id: { in: keys } }, select: { id: true, name: true } });
    labels = new Map(values.map((item) => [item.id, item.name]));
  } else if (job.reportKey === "project-spend" && keys.length) {
    const values = await database.corporateProject.findMany({ where: { organizationId: job.organizationId, id: { in: keys } }, select: { id: true, code: true, name: true } });
    labels = new Map(values.map((item) => [item.id, { code: item.code, name: item.name }]));
  } else if (job.reportKey === "vendor-spend" && keys.length) {
    const values = await database.corporateVendor.findMany({ where: { organizationId: job.organizationId, id: { in: keys } }, select: { id: true, code: true, name: true } });
    labels = new Map(values.map((item) => [item.id, { code: item.code, name: item.name }]));
  }
  const grouped = new Map();
  for (const row of rows) {
    const key = String(row[field]);
    const item = grouped.get(key) || { id: key, actual: 0n, committed: 0n, rejected: 0n, other: 0n, expenseCount: 0 };
    const amount = BigInt(row._sum.amountMinor || 0);
    if (row.status === "approved") item.actual += amount;
    else if (["pending", "in_review", "flagged"].includes(row.status)) item.committed += amount;
    else if (row.status === "rejected") item.rejected += amount;
    else item.other += amount;
    item.expenseCount += row._count._all;
    grouped.set(key, item);
  }
  const data = [...grouped.values()].map((item) => ({
    id: item.id,
    ...(job.reportKey === "category-spend" ? { name: item.id } : job.reportKey === "department-spend" ? { name: labels.get(item.id) || "Department" } : { ...labels.get(item.id) }),
    actual: money(item.actual), committed: money(item.committed), rejected: money(item.rejected), other: money(item.other), expenseCount: item.expenseCount,
  })).sort((a,b) => {
    const left = BigInt(a.actual.amountMinor) + BigInt(a.committed.amountMinor);
    const right = BigInt(b.actual.amountMinor) + BigInt(b.committed.amountMinor);
    return left === right ? String(a.name || a.code || a.id).localeCompare(String(b.name || b.code || b.id)) : left > right ? -1 : 1;
  });
  return { data, meta };
}

export async function dispatchCorporateReportJobs(database, { limit = MAX_JOB_BATCH, now = new Date() } = {}) {
  const jobs = await database.corporateReportJob.findMany({
    where: {
      availableAt: { lte: now },
      OR: [{ status: "PENDING" }, { status: "FAILED", attempts: { lt: MAX_JOB_ATTEMPTS } }, { status: "PROCESSING", lockedUntil: { lt: now } }],
    },
    orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }],
    take: Math.min(Math.max(1, limit), MAX_JOB_BATCH),
    select: { id: true },
  });
  let completed = 0, failed = 0, skipped = 0;
  for (const { id } of jobs) {
    const token = randomUUID();
    const claimed = await database.corporateReportJob.updateMany({
      where: {
        id, availableAt: { lte: now },
        OR: [{ status: "PENDING" }, { status: "FAILED", attempts: { lt: MAX_JOB_ATTEMPTS } }, { status: "PROCESSING", lockedUntil: { lt: now } }],
      },
      data: { status: "PROCESSING", lockToken: token, lockedUntil: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } },
    });
    if (!claimed.count) { skipped += 1; continue; }
    const job = await database.corporateReportJob.findUnique({ where: { id }, include: { schedule: { select: { timezone: true } } } });
    try {
      if (!job || !REPORT_KEYS.has(job.reportKey)) throw new Error("INVALID_REPORT_JOB");
      const payload = await buildReportPayload(database, job);
      if (job.type === "SNAPSHOT") {
        await database.$transaction(async (tx) => {
          const current = await tx.corporateReportJob.findFirst({ where: { id, status: "PROCESSING", lockToken: token } });
          if (!current) throw new Error("REPORT_JOB_LEASE_LOST");
          const snapshot = await persistCorporateReportSnapshot(tx, {
            organizationId: job.organizationId, reportKey: job.reportKey,
            periodStart: job.periodStart, periodEnd: job.periodEnd,
            currency: payload.meta?.currency || payload.currency,
            payload, generatedById: job.requestedById,
          });
          await tx.corporateReportJob.updateMany({
            where: { id, status: "PROCESSING", lockToken: token },
            data: { status: "COMPLETED", result: { snapshotId: snapshot.id }, resultSha256: snapshot.payloadSha256, completedAt: new Date(), lockToken: null, lockedUntil: null },
          });
        });
      } else {
        const rows = Array.isArray(payload.data) ? payload.data : [payload];
        const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((key) => key !== "meta");
        const csvRows = [columns, ...rows.map((row) => columns.map((key) => {
          const value = row[key];
          return value && typeof value === "object" ? JSON.stringify(value) : value ?? "";
        }))];
        const csv = toCsv(csvRows);
        if (Buffer.byteLength(csv, "utf8") > 1_000_000) throw new Error("EXPORT_TOO_LARGE");
        const digest = createHash("sha256").update(csv).digest("hex");
        const result = { format: "csv", content: csv };
        await database.corporateReportJob.updateMany({
          where: { id, status: "PROCESSING", lockToken: token },
          data: { status: "COMPLETED", result, resultSha256: digest, completedAt: new Date(), lockToken: null, lockedUntil: null },
        });
      }
      completed += 1;
    } catch (error) {
      const latest = await database.corporateReportJob.findUnique({ where: { id }, select: { attempts: true } });
      const terminal = (latest?.attempts || MAX_JOB_ATTEMPTS) >= MAX_JOB_ATTEMPTS;
      await database.corporateReportJob.updateMany({
        where: { id, status: "PROCESSING", lockToken: token },
        data: {
          status: terminal ? "DEAD" : "FAILED",
          errorCode: String(error?.message || "REPORT_JOB_FAILED").slice(0,80),
          availableAt: new Date(now.getTime() + Math.min(6 * 60 * 60 * 1000, 30_000 * (2 ** Math.max(0,(latest?.attempts || 1)-1)))),
          lockToken: null, lockedUntil: null,
        },
      });
      failed += 1;
    }
  }
  return { scanned: jobs.length, completed, failed, skipped };
}
