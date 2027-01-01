import { describe, expect, it } from "vitest";
import { isVendorStatusTransitionAllowed } from "@/lib/corporate/vendors";

describe("corporate vendor lifecycle", () => {
  it("allows only explicitly supported vendor status transitions", () => {
    expect(isVendorStatusTransitionAllowed("ACTIVE", "BLOCKED")).toBe(true);
    expect(isVendorStatusTransitionAllowed("INACTIVE", "ACTIVE")).toBe(true);
    expect(isVendorStatusTransitionAllowed("BLOCKED", "UNDER_REVIEW")).toBe(true);
    expect(isVendorStatusTransitionAllowed("BLOCKED", "ACTIVE")).toBe(false);
    expect(isVendorStatusTransitionAllowed("ACTIVE", "ACTIVE")).toBe(false);
    expect(isVendorStatusTransitionAllowed("UNKNOWN", "ACTIVE")).toBe(false);
  });
});
