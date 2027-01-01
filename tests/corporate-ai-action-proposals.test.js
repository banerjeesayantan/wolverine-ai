import { describe, expect, it } from "vitest";
import {
  corporateAIActionProposalDto,
  hashCorporateAIActionPayload,
  normalizeBudgetAllocationProposal,
} from "@/lib/corporate/ai-action-proposals";

describe("corporate AI action proposal helpers", () => {
  it("normalizes allocations into deterministic department order", () => {
    expect(normalizeBudgetAllocationProposal({ allocations: [
      { departmentId: "dept-b", allocatedMinor: 200 },
      { departmentId: "dept-a", allocatedMinor: 100 },
    ] })).toEqual([
      { departmentId: "dept-a", allocatedMinor: 100 },
      { departmentId: "dept-b", allocatedMinor: 200 },
    ]);
  });

  it("rejects duplicate departments, fractional amounts, and oversized lists", () => {
    expect(() => normalizeBudgetAllocationProposal({ allocations: [
      { departmentId: "dept-a", allocatedMinor: 100 },
      { departmentId: "dept-a", allocatedMinor: 200 },
    ] })).toThrow("only once");
    expect(() => normalizeBudgetAllocationProposal({ allocations: [
      { departmentId: "dept-a", allocatedMinor: 1.5 },
    ] })).toThrow("positive integer");
    expect(() => normalizeBudgetAllocationProposal({ allocations: new Array(501).fill({ departmentId: "d", allocatedMinor: 1 }) })).toThrow("bounded");
  });

  it("hashes canonical payloads independent of object key and allocation order", () => {
    const first = { reason: "Rebalance", allocations: normalizeBudgetAllocationProposal({ allocations: [
      { departmentId: "b", allocatedMinor: 2 }, { departmentId: "a", allocatedMinor: 1 },
    ] }) };
    const second = { allocations: normalizeBudgetAllocationProposal({ allocations: [
      { departmentId: "a", allocatedMinor: 1 }, { departmentId: "b", allocatedMinor: 2 },
    ] }), reason: "Rebalance" };
    expect(hashCorporateAIActionPayload(first)).toBe(hashCorporateAIActionPayload(second));
    expect(hashCorporateAIActionPayload(first)).not.toBe(hashCorporateAIActionPayload({ ...first, reason: "Different" }));
  });

  it("returns a safe proposal DTO without internal ORM relations", () => {
    const dto = corporateAIActionProposalDto({
      id: "proposal-1", actionType: "BUDGET_ALLOCATION_ADJUSTMENT", status: "PENDING",
      targetId: "budget-1", expectedVersion: 2, payload: { allocations: [] },
      payloadHash: "a".repeat(64), reason: "Rebalance", proposedById: "user-1",
      decidedById: null, decisionReason: null, expiresAt: new Date("2027-01-08T00:00:00Z"),
      executedAt: null, createdAt: new Date("2027-01-01T00:00:00Z"),
      updatedAt: new Date("2027-01-01T00:00:00Z"), organization: { secret: true },
    });
    expect(dto).not.toHaveProperty("organization");
    expect(dto.status).toBe("PENDING");
  });
});
