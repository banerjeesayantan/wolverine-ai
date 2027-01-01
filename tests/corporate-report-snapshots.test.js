import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createCorporateReportSnapshotInput } from "@/lib/corporate/report-snapshots";
import { persistCorporateReportSnapshot } from "@/lib/corporate/report-snapshot-service";

const base = {
  organizationId: "org-1", reportKey: "overview",
  periodStart: "2026-01-01T00:00:00.000Z", periodEnd: "2026-02-01T00:00:00.000Z",
  currency: "USD", generatedById: "user-1",
  payload: { totals: { actualMinor: 123n, committedMinor: 456n }, generatedAt: new Date("2026-02-01T00:00:00.000Z") },
};

describe("corporate report snapshot integrity", () => {
  it("normalizes integer values and hashes deterministic JSON", () => {
    const snapshot = createCorporateReportSnapshotInput(base);
    const expected = { generatedAt: "2026-02-01T00:00:00.000Z", totals: { actualMinor: "123", committedMinor: "456" } };
    expect(snapshot.payload).toEqual(expected);
    expect(snapshot.payloadSha256).toBe(createHash("sha256").update(JSON.stringify(expected)).digest("hex"));
  });
  it("produces the same hash regardless of object insertion order", () => {
    expect(createCorporateReportSnapshotInput({ ...base, payload: { b: 2, a: 1 } }).payloadSha256)
      .toBe(createCorporateReportSnapshotInput({ ...base, payload: { a: 1, b: 2 } }).payloadSha256);
  });
  it("persists only validated server-provided snapshot input", async () => {
    const create = vi.fn(async ({ data }) => ({ id: "snap-1", ...data, generatedAt: new Date("2026-02-01T00:00:00.000Z") }));
    const result = await persistCorporateReportSnapshot({ corporateReportSnapshot: { create } }, base);
    expect(create).toHaveBeenCalledOnce();
    expect(result.organizationId).toBe("org-1");
    expect(result.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it.each([
    [{ ...base, reportKey: "personal-finance" }],
    [{ ...base, reportKey: "expenses" }],
    [{ ...base, currency: "usd" }],
    [{ ...base, periodEnd: base.periodStart }],
    [{ ...base, generatedById: "" }],
    [{ ...base, payload: [1, 2, 3] }],
    [{ ...base, payload: { amount: Number.NaN } }],
  ])("rejects invalid snapshot input", (input) => expect(() => createCorporateReportSnapshotInput(input)).toThrow(TypeError));
});
