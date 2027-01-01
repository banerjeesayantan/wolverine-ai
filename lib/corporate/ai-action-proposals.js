import { createHash } from "node:crypto";
import { stableJson } from "@/lib/corporate/budgets";

export function normalizeBudgetAllocationProposal(input) {
  if (!input || !Array.isArray(input.allocations) || input.allocations.length > 500) {
    throw new TypeError("A valid bounded allocation list is required.");
  }
  const allocations = input.allocations.map((item) => {
    if (!item || typeof item.departmentId !== "string" || !item.departmentId.trim()
      || !Number.isSafeInteger(item.allocatedMinor) || item.allocatedMinor <= 0
      || item.allocatedMinor > 1e13) {
      throw new TypeError("Each allocation requires a department and a positive integer minor-unit amount.");
    }
    return { departmentId: item.departmentId.trim(), allocatedMinor: item.allocatedMinor };
  }).sort((a, b) => a.departmentId.localeCompare(b.departmentId));

  if (new Set(allocations.map((item) => item.departmentId)).size !== allocations.length) {
    throw new TypeError("A department can appear only once in a proposal.");
  }
  return allocations;
}

export function hashCorporateAIActionPayload(payload) {
  return createHash("sha256").update(JSON.stringify(stableJson(payload))).digest("hex");
}

export function corporateAIActionProposalDto(proposal) {
  return {
    id: proposal.id,
    actionType: proposal.actionType,
    status: proposal.status,
    targetId: proposal.targetId,
    expectedVersion: proposal.expectedVersion,
    payload: proposal.payload,
    payloadHash: proposal.payloadHash,
    reason: proposal.reason,
    proposedById: proposal.proposedById,
    decidedById: proposal.decidedById,
    decisionReason: proposal.decisionReason,
    expiresAt: proposal.expiresAt,
    executedAt: proposal.executedAt,
    createdAt: proposal.createdAt,
    updatedAt: proposal.updatedAt,
  };
}
