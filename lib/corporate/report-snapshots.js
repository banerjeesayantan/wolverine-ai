import { createHash } from "node:crypto";

const REPORT_KEYS = new Set([
  "overview", "department-spend", "project-spend", "vendor-spend", "category-spend", "expenses",
]);

function canonicalize(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Report snapshots cannot contain non-finite numbers.");
    return value;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError("Report snapshots cannot contain invalid dates.");
    return value.toISOString();
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "object") {
    const result = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) result[key] = canonicalize(value[key]);
    }
    return result;
  }
  throw new TypeError("Report snapshots may contain only JSON-compatible values.");
}

export function createCorporateReportSnapshotInput({
  organizationId, reportKey, periodStart, periodEnd, currency, payload, generatedById,
}) {
  if (typeof organizationId !== "string" || !organizationId.trim()) throw new TypeError("A valid organization is required.");
  if (!REPORT_KEYS.has(reportKey) || reportKey === "expenses") throw new TypeError("Unsupported snapshot report key.");
  if (typeof generatedById !== "string" || !generatedById.trim()) throw new TypeError("A generating user is required.");
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) throw new TypeError("Currency must be an uppercase ISO 4217 code.");
  const start = new Date(periodStart);
  const end = new Date(periodEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new TypeError("Report snapshot period must be a valid, increasing date range.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("Report snapshot payload must be a JSON object.");
  const normalizedPayload = canonicalize(payload);
  const payloadSha256 = createHash("sha256").update(JSON.stringify(normalizedPayload)).digest("hex");
  return { organizationId, reportKey, periodStart: start, periodEnd: end, currency, payload: normalizedPayload, payloadSha256, generatedById };
}

export async function persistCorporateReportSnapshot(database, input) {
  const data = createCorporateReportSnapshotInput(input);
  return database.corporateReportSnapshot.create({
    data,
    select: {
      id: true, organizationId: true, reportKey: true, periodStart: true, periodEnd: true,
      currency: true, payload: true, payloadSha256: true, generatedById: true, generatedAt: true,
    },
  });
}
