import { createCorporateReportSnapshotInput } from "@/lib/corporate/report-snapshots";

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
