const REPORT_KEYS = new Set([
  "overview",
  "department-spend",
  "project-spend",
  "vendor-spend",
  "category-spend",
]);

const FREQUENCIES = new Set(["DAILY", "WEEKLY", "MONTHLY"]);

function isIntegerBetween(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function createCorporateReportScheduleInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("A report schedule input is required.");
  }

  const {
    organizationId, reportKey, frequency, timezone, hour, minute,
    weekday = null, dayOfMonth = null, nextRunAt, idempotencyKey,
    createdById, updatedById,
  } = input;

  if (typeof organizationId !== "string" || !organizationId.trim()) {
    throw new TypeError("A valid organization is required.");
  }
  if (!REPORT_KEYS.has(reportKey)) throw new TypeError("Unsupported corporate report key.");
  if (!FREQUENCIES.has(frequency)) throw new TypeError("Unsupported report schedule frequency.");
  if (typeof timezone !== "string" || timezone.length > 64) {
    throw new TypeError("A valid IANA time zone is required.");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date(0));
  } catch {
    throw new TypeError("A valid IANA time zone is required.");
  }
  if (!isIntegerBetween(hour, 0, 23) || !isIntegerBetween(minute, 0, 59)) {
    throw new TypeError("Schedule hour and minute are invalid.");
  }
  if (frequency === "WEEKLY" && !isIntegerBetween(weekday, 0, 6)) {
    throw new TypeError("Weekly schedules require weekday from 0 (Sunday) to 6 (Saturday).");
  }
  if (frequency !== "WEEKLY" && weekday !== null) {
    throw new TypeError("Weekday is only valid for weekly schedules.");
  }
  if (frequency === "MONTHLY" && !isIntegerBetween(dayOfMonth, 1, 31)) {
    throw new TypeError("Monthly schedules require dayOfMonth from 1 to 31.");
  }
  if (frequency !== "MONTHLY" && dayOfMonth !== null) {
    throw new TypeError("dayOfMonth is only valid for monthly schedules.");
  }

  const nextRun = new Date(nextRunAt);
  if (Number.isNaN(nextRun.getTime())) throw new TypeError("A valid next run timestamp is required.");
  if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 200) {
    throw new TypeError("A valid idempotency key is required.");
  }
  if (typeof createdById !== "string" || !createdById.trim()
    || typeof updatedById !== "string" || !updatedById.trim()) {
    throw new TypeError("Schedule creator and updater are required.");
  }

  return {
    organizationId, reportKey, frequency, timezone, hour, minute,
    weekday, dayOfMonth, nextRunAt: nextRun, idempotencyKey,
    createdById, updatedById,
  };
}
