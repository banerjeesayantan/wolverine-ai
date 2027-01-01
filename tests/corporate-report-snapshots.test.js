import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createCorporateReportSnapshotInput } from "@/lib/corporate/report-snapshots";

const base = {
  organizationId: "org-1",
  reportKey: "overview",
  periodStart: "2026-01-01T00:00:00.000Z",
  periodEnd: "2026-02-01T00:00:00.000Z",
  currency: "USD",
  generatedById: "user-1",
  payload: { totals: { actualMinor: 123n, committedMinor: 456n }, generatedAt: new Date("2026-02-01T00:00:00.000Z") },
};

describe("corporate report snapshot integrity", () => {
  it("normalizes exact integer values and hashes a deterministic JSON payload", () => {
    const snapshot = createCorporateReportSnapshotInput(base);
    const expectedPayload = {
      generatedAt: "2026-02-01T00:00:00.000Z",
      totals: { actualMinor: "123", committedMinor: "456" },
    };
    expect(snapshot.payload).toEqual(expectedPayload);
    expect(snapshot.payloadSha256).toBe(createHash("sha256").update(JSON.stringify(expectedPayload)).digest("hex"));
  });

  it("produces the same hash regardless of object insertion order", () => {
    const first = createCorporateReportSnapshotInput({ ...base, payload: { b: 2, a: 1 } });
    const second = createCorporateReportSnapshotInput({ ...base, payload: { a: 1, b: 2 } });
    expect(first.payloadSha256).toBe(second.payloadSha256);
  });

  it.each([
    [{ ...base, reportKey: "personal-finance" }],
    [{ ...base, currency: "usd" }],
    [{ ...base, periodEnd: base.periodStart }],
    [{ ...base, generatedById: "" }],
    [{ ...base, payload: [1, 2, 3] }],
    [{ ...base, payload: { amount: Number.NaN } }],
  ])("rejects invalid snapshot input", (input) => {
    expect(() => createCorporateReportSnapshotInput(input)).toThrow(TypeError);
  });
});
