import { describe, expect, it } from "vitest";
import {
  addCorporateReportAmount,
  classifyCorporateExpenseStatus,
  createCorporateReportTotals,
} from "@/lib/corporate/reports";

describe("corporate reporting classifications", () => {
  it("separates approved actuals from open commitments and rejected spend", () => {
    expect(classifyCorporateExpenseStatus("approved")).toBe("actual");
    for (const status of ["pending", "in_review", "flagged"]) {
      expect(classifyCorporateExpenseStatus(status)).toBe("committed");
    }
    expect(classifyCorporateExpenseStatus("rejected")).toBe("rejected");
    expect(classifyCorporateExpenseStatus("unknown")).toBe("other");
  });

  it("aggregates exact integer minor units without floating-point conversion", () => {
    const totals = createCorporateReportTotals();
    addCorporateReportAmount(totals, "approved", 9007199254740000n);
    addCorporateReportAmount(totals, "approved", 500n);
    addCorporateReportAmount(totals, "flagged", 1250n);
    addCorporateReportAmount(totals, "rejected", 700n);
    expect(totals).toEqual({
      actualMinor: 9007199254740500n,
      committedMinor: 1250n,
      rejectedMinor: 700n,
      otherMinor: 0n,
    });
  });
});
