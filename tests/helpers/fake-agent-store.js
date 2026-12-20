// In-memory implementation of the store interface used by the agent runtime.
export function createFakeAgentStore() {
  let id = 1;
  const executions = new Map(), approvals = new Map();
  const clone = (o) => (o ? structuredClone(o) : o);
  return {
    _executions: executions, _approvals: approvals,
    async createExecution({ userId, agent, input }) {
      const e = { id: `ex${id++}`, userId, agent, input, status: "RUNNING", steps: [], attempts: 1 };
      executions.set(e.id, e); return clone(e);
    },
    async updateExecution(execId, patch) { Object.assign(executions.get(execId), patch, patch.steps ? { steps: [...patch.steps] } : {}); },
    async appendStep(execId, step) { executions.get(execId).steps.push(step); },
    async findPendingApproval(userId, action, payloadKey, now) {
      return clone([...approvals.values()].find((a) => a.userId === userId && a.action === action && a.payloadKey === payloadKey && a.status === "PENDING" && new Date(a.expiresAt) > now));
    },
    async createApproval(a) { const row = { id: `ap${id++}`, status: "PENDING", ...a }; approvals.set(row.id, row); return clone(row); },
    async getApproval(userId, approvalId) { const a = approvals.get(approvalId); return a && a.userId === userId ? clone(a) : null; },
    async getExecution(userId, executionId) { const e = executions.get(executionId); return e && e.userId === userId ? clone(e) : null; },
    // compare-and-set: only a PENDING approval can be decided, and only once
    async decideApproval(userId, approvalId, status, at = new Date()) {
      const a = approvals.get(approvalId);
      if (!a || a.userId !== userId || a.status !== "PENDING") return false;
      const expired = new Date(a.expiresAt) <= at;
      if (status === "EXPIRED" ? !expired : expired) return false;
      a.status = status;
      a.decidedAt = at;
      return true;
    },
    async countPendingApprovals(userId, executionId) {
      return [...approvals.values()].filter((a) => a.userId === userId && a.executionId === executionId && a.status === "PENDING").length;
    },
  };
}
