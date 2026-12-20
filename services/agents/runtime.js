import { z } from "zod";
import { AppError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";

// Small, explicit agent runtime. Agents are deterministic workflows that call named tools;
// the LLM is used inside tools only to explain verified data. Guarantees enforced here:
//  - an agent can call only the tools in its allow-list
//  - every tool input is schema-validated; userId always comes from the runtime, never from input
//  - consequential tools never run during the agent run: they create an approval request instead
//  - approvals are user-scoped, expire, and can be decided exactly once (compare-and-set)
//  - every run records ordered steps, attempts and token usage

export class RetryableError extends AppError {
  constructor(message = "Temporary failure") { super(message, "RETRYABLE", 503); this.retryable = true; }
}

export const defineTool = (def) => {
  if (!def?.name || !def.inputSchema || typeof def.run !== "function") throw new Error("Invalid tool definition");
  return { consequential: false, ...def };
};

export const stable = (v) =>
  JSON.stringify(v, (_k, val) => (val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, val[k]])) : val));

export function createRuntime({ store, repo, tools, agents, email = null, model = null, now = () => new Date(), sleep = () => Promise.resolve(), maxAttempts = 3, approvalTtlMs = 72 * 3600 * 1000 }) {
  const toolMap = Object.fromEntries(tools.map((t) => [t.name, t]));
  const baseCtx = (userId) => ({ userId, repo, email, model, now });

  async function runAgent(userId, agentName, rawInput = {}) {
    const agent = agents[agentName];
    if (!agent) throw new NotFoundError("Unknown agent");
    const input = agent.inputSchema.parse(rawInput);
    const execution = await store.createExecution({ userId, agent: agentName, input });
    const steps = [];
    const usage = { tokensIn: 0, tokensOut: 0 };
    let pendingApprovals = 0;

    const callTool = async (name, rawToolInput = {}) => {
      if (!agent.allowedTools.includes(name)) {
        steps.push({ tool: name, status: "denied", at: now().toISOString() });
        throw new ForbiddenError(`Agent "${agentName}" is not permitted to use tool "${name}"`);
      }
      const tool = toolMap[name];
      if (!tool) throw new NotFoundError(`Unknown tool: ${name}`);
      const parsed = tool.inputSchema.parse(rawToolInput); // unknown keys (e.g. userId) are stripped
      if (tool.consequential) {
        const key = stable(parsed);
        // One open request per (user, action, payload): scheduled runs must not pile up duplicate approvals.
        const existing = await store.findPendingApproval(userId, name, key, now());
        if (existing) {
          // A retry can find the approval created by this same execution. Keep
          // that execution in AWAITING_APPROVAL; approvals from earlier runs do
          // not belong to this execution and must not hold it open.
          if (existing.executionId === execution.id) pendingApprovals += 1;
          steps.push({ tool: name, status: "approval_already_pending", approvalId: existing.id, at: now().toISOString() });
          return { status: "pending_approval", approvalId: existing.id, reused: true };
        }
        const approval = await store.createApproval({ userId, executionId: execution.id, action: name, payload: parsed, payloadKey: key, expiresAt: new Date(now().getTime() + approvalTtlMs), now: now() });
        if (approval.reused) {
          if (approval.executionId === execution.id) pendingApprovals += 1;
          steps.push({ tool: name, status: "approval_already_pending", approvalId: approval.id, at: now().toISOString() });
          return { status: "pending_approval", approvalId: approval.id, reused: true };
        }
        pendingApprovals += 1;
        steps.push({ tool: name, status: "awaiting_approval", approvalId: approval.id, at: now().toISOString() });
        return { status: "pending_approval", approvalId: approval.id };
      }
      const result = await tool.run(baseCtx(userId), parsed);
      if (result?.usage) { usage.tokensIn += result.usage.tokensIn ?? 0; usage.tokensOut += result.usage.tokensOut ?? 0; }
      steps.push({ tool: name, status: "ok", at: now().toISOString() });
      return result;
    };

    let attempts = 0, lastError = null, output = null;
    while (attempts < maxAttempts) {
      attempts += 1;
      pendingApprovals = 0;
      try {
        output = await agent.run({ userId, input, callTool, now });
        lastError = null;
        break;
      } catch (e) {
        lastError = e;
        steps.push({ tool: null, status: "error", message: e.message, attempt: attempts, at: now().toISOString() });
        if (!e.retryable || attempts >= maxAttempts) break;
        await sleep(Math.min(1000 * 2 ** (attempts - 1), 8000));
      }
    }

    const done = { attempts, steps, tokensIn: usage.tokensIn || null, tokensOut: usage.tokensOut || null, finishedAt: now() };
    if (lastError) {
      const safe = lastError instanceof AppError ? lastError.message : "Agent run failed";
      await store.updateExecution(execution.id, { ...done, status: "FAILED", error: safe });
      return { executionId: execution.id, status: "FAILED", error: safe, attempts };
    }
    const status = pendingApprovals > 0 ? "AWAITING_APPROVAL" : "SUCCEEDED";
    await store.updateExecution(execution.id, { ...done, status, output, finishedAt: status === "SUCCEEDED" ? now() : null });
    return { executionId: execution.id, status, output, attempts };
  }

  async function decideApproval(userId, approvalId, decision) {
    if (!["APPROVE", "REJECT"].includes(decision)) throw new ValidationError("Invalid decision");
    const approval = await store.getApproval(userId, approvalId); // scoped: another user's id looks like "not found"
    if (!approval) throw new NotFoundError("Approval not found");
    if (approval.status !== "PENDING") throw new ValidationError("This request has already been decided");
    const execution = await store.getExecution(userId, approval.executionId);
    if (!execution) throw new NotFoundError("Approval not found");
    if (execution.status !== "AWAITING_APPROVAL") {
      const at = now();
      const cancelled = await store.decideApproval(userId, approvalId, "REJECTED", at);
      if (cancelled) {
        await store.appendStep(approval.executionId, {
          tool: approval.action,
          status: "cancelled",
          at: at.toISOString(),
          reason: "parent_execution_not_awaiting_approval",
        });
      }
      throw new ValidationError("This agent run is no longer awaiting approval");
    }
    if (new Date(approval.expiresAt) <= now()) {
      await expireApproval(userId, approval);
      throw new ValidationError("This approval request has expired");
    }
    const claimed = await store.decideApproval(userId, approvalId, decision === "APPROVE" ? "APPROVED" : "REJECTED", now());
    if (!claimed) {
      // The deadline may pass between the read above and the database CAS.
      const latest = await store.getApproval(userId, approvalId);
      if (latest?.status === "PENDING" && new Date(latest.expiresAt) <= now()) {
        await expireApproval(userId, latest);
        throw new ValidationError("This approval request has expired");
      }
      throw new ValidationError("This request has already been decided");
    }

    const step = { tool: approval.action, at: now().toISOString() };
    if (decision === "REJECT") {
      await store.appendStep(approval.executionId, { ...step, status: "rejected" });
      await finishIfSettled(userId, approval.executionId);
      return { status: "REJECTED" };
    }
    const tool = toolMap[approval.action];
    try {
      if (!tool) throw new NotFoundError(`Unknown tool: ${approval.action}`);
      const payload = tool.inputSchema.parse(approval.payload); // re-validated at execution time
      const result = await tool.run(baseCtx(userId), payload); // userId = authenticated user, not payload
      await store.appendStep(approval.executionId, { ...step, status: "executed" });
      await finishIfSettled(userId, approval.executionId);
      return { status: "EXECUTED", result };
    } catch (e) {
      const safe = e instanceof AppError ? e.message : "Action failed";
      await store.appendStep(approval.executionId, { ...step, status: "failed", message: safe });
      await store.updateExecution(approval.executionId, { status: "FAILED", error: safe, finishedAt: now() });
      throw e instanceof AppError ? e : new AppError("Action failed", "ACTION_FAILED", 500);
    }
  }

  async function expireApproval(userId, approval) {
    const at = now();
    const expired = await store.decideApproval(userId, approval.id, "EXPIRED", at);
    if (!expired) return false;
    await store.appendStep(approval.executionId, {
      tool: approval.action,
      status: "expired",
      at: at.toISOString(),
    });
    await finishIfSettled(userId, approval.executionId);
    return true;
  }

  async function finishIfSettled(userId, executionId) {
    const stillPending = await store.countPendingApprovals(userId, executionId);
    if (stillPending === 0) await store.updateExecution(executionId, { status: "SUCCEEDED", finishedAt: now() });
  }

  return { runAgent, decideApproval };
}

export const agentInput = (shape = {}) => z.object(shape);
