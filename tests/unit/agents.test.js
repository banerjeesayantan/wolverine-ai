import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { createRuntime, defineTool, RetryableError } from "@/services/agents/runtime";
import { tools } from "@/services/agents/tools";
import { agents } from "@/services/agents/agents";
import { createFakeAgentStore } from "../helpers/fake-agent-store";

const NOW = new Date("2026-12-18T12:00:00Z");
const T = (id, type, amount, date, category = "food") => ({ id, type, amount, date: new Date(date), category, status: "COMPLETED" });

function setup({ budget = { amount: "1000.00" }, txs, email, model = null, extraTools = [], extraAgents = {}, runtimeOpts = {} } = {}) {
  const store = createFakeAgentStore();
  const alerts = new Map();
  const repo = {
    getTransactions: vi.fn(async (userId) => (userId === "alice" ? txs ?? [] : [])),
    getBudget: vi.fn(async (userId) => (userId === "alice" ? budget : null)),
    getAccounts: vi.fn(async () => []),
    getRates: vi.fn(async () => []),
    saveAlert: vi.fn(async (userId, a) => { const k = `${userId}:${a.dedupeKey}`; const created = !alerts.has(k); alerts.set(k, a); return { created }; }),
    saveInsight: vi.fn(async () => ({ id: "ins1" })),
    updateBudget: vi.fn(async () => {}),
    getUserEmail: vi.fn(async (userId) => (userId === "alice" ? "alice@example.com" : "bob@example.com")),
  };
  const mail = email ?? { send: vi.fn(async () => ({ success: true })) };
  const runtime = createRuntime({ store, repo, tools: [...tools, ...extraTools], agents: { ...agents, ...extraAgents }, email: mail, model, now: () => NOW, ...runtimeOpts });
  return { store, repo, mail, runtime, alerts };
}
const overBudget = [T("1", "EXPENSE", "700.00", "2026-12-03T00:00:00Z", "housing"), T("2", "EXPENSE", "550.00", "2026-12-10T00:00:00Z", "food")];

describe("budget monitor (detect -> investigate -> analyse -> recommend -> approve -> record)", () => {
  it("within budget: no alert, no approval", async () => {
    const { runtime, repo, store } = setup({ txs: [T("1", "EXPENSE", "100.00", "2026-12-03T00:00:00Z")] });
    const r = await runtime.runAgent("alice", "budget_monitor", {});
    expect(r).toMatchObject({ status: "SUCCEEDED", output: { result: "within_budget" } });
    expect(repo.saveAlert).not.toHaveBeenCalled();
    expect(store._approvals.size).toBe(0);
  });
  it("over budget: raises an alert and PROPOSES a budget change without applying it", async () => {
    const { runtime, repo, store, alerts } = setup({ txs: overBudget });
    const r = await runtime.runAgent("alice", "budget_monitor", {});
    expect(r.status).toBe("AWAITING_APPROVAL");
    expect(alerts.size).toBe(1);
    expect(repo.updateBudget).not.toHaveBeenCalled(); // consequential: NOT executed
    const [approval] = [...store._approvals.values()];
    expect(approval).toMatchObject({ action: "update_budget", status: "PENDING", userId: "alice" });
    expect(approval.payload.amount).toBe("1375.00"); // 1250 * 1.1 rounded up
    expect(store._executions.get(r.executionId).steps.map((s) => `${s.tool}:${s.status}`)).toEqual([
      "get_budget_status:ok", "get_month_summary:ok", "create_risk_alert:ok", "update_budget:awaiting_approval",
    ]);
  });
  it("approval executes exactly once and settles the run", async () => {
    const { runtime, repo, store } = setup({ txs: overBudget });
    const r = await runtime.runAgent("alice", "budget_monitor", {});
    const id = [...store._approvals.keys()][0];
    const out = await runtime.decideApproval("alice", id, "APPROVE");
    expect(out.status).toBe("EXECUTED");
    expect(repo.updateBudget).toHaveBeenCalledTimes(1);
    expect(repo.updateBudget).toHaveBeenCalledWith("alice", "1375.00");
    expect(store._executions.get(r.executionId).status).toBe("SUCCEEDED");
    await expect(runtime.decideApproval("alice", id, "APPROVE")).rejects.toThrow(/already been decided/);
    expect(repo.updateBudget).toHaveBeenCalledTimes(1);
  });
  it("concurrent approvals execute the action only once", async () => {
    const { runtime, repo, store } = setup({ txs: overBudget });
    await runtime.runAgent("alice", "budget_monitor", {});
    const id = [...store._approvals.keys()][0];
    const results = await Promise.allSettled([1, 2, 3].map(() => runtime.decideApproval("alice", id, "APPROVE")));
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(repo.updateBudget).toHaveBeenCalledTimes(1);
  });
  it("rejection never executes the action", async () => {
    const { runtime, repo, store } = setup({ txs: overBudget });
    const r = await runtime.runAgent("alice", "budget_monitor", {});
    expect((await runtime.decideApproval("alice", [...store._approvals.keys()][0], "REJECT")).status).toBe("REJECTED");
    expect(repo.updateBudget).not.toHaveBeenCalled();
    expect(store._executions.get(r.executionId).status).toBe("SUCCEEDED");
  });
  it("a failed parent execution cannot later execute its pending approval", async () => {
    const failingAfterApproval = {
      inputSchema: z.object({}),
      allowedTools: ["update_budget"],
      run: async ({ callTool }) => {
        await callTool("update_budget", { amount: "123.00" });
        throw new Error("failure after proposal");
      },
    };
    const { runtime, repo, store } = setup({ txs: overBudget, extraAgents: { failingAfterApproval } });
    const result = await runtime.runAgent("alice", "failingAfterApproval", {});
    expect(result.status).toBe("FAILED");
    const approval = [...store._approvals.values()][0];
    await expect(runtime.decideApproval("alice", approval.id, "APPROVE"))
      .rejects.toThrow(/no longer awaiting approval/);
    expect(repo.updateBudget).not.toHaveBeenCalled();
    expect(store._approvals.get(approval.id).status).toBe("REJECTED");
    expect(store._executions.get(result.executionId).status).toBe("FAILED");
    expect(store._executions.get(result.executionId).steps.some((step) => step.status === "cancelled")).toBe(true);
  });
  it("another user cannot see or decide the approval", async () => {
    const { runtime, repo, store } = setup({ txs: overBudget });
    await runtime.runAgent("alice", "budget_monitor", {});
    await expect(runtime.decideApproval("bob", [...store._approvals.keys()][0], "APPROVE")).rejects.toThrow(/not found/i);
    expect(repo.updateBudget).not.toHaveBeenCalled();
  });
  it("expired approvals cannot be executed", async () => {
    const { runtime, repo, store } = setup({ txs: overBudget });
    await runtime.runAgent("alice", "budget_monitor", {});
    [...store._approvals.values()][0].expiresAt = new Date("2026-12-01T00:00:00Z");
    const id = [...store._approvals.keys()][0];
    await expect(runtime.decideApproval("alice", id, "APPROVE")).rejects.toThrow(/expired/);
    expect(repo.updateBudget).not.toHaveBeenCalled();
    const execution = [...store._executions.values()][0];
    expect(execution.status).toBe("SUCCEEDED");
    expect(execution.steps.some((step) => step.status === "expired")).toBe(true);
  });
  it("re-running (e.g. the daily schedule) does not duplicate alerts or open approvals", async () => {
    const { runtime, store, alerts } = setup({ txs: overBudget });
    const first = await runtime.runAgent("alice", "budget_monitor", {});
    const second = await runtime.runAgent("alice", "budget_monitor", {});
    expect(alerts.size).toBe(1);
    expect(store._approvals.size).toBe(1);
    expect(first.status).toBe("AWAITING_APPROVAL");
    expect(second.status).toBe("SUCCEEDED"); // nothing new for the user to decide
    expect(store._executions.get(second.executionId).steps.some((s) => s.status === "approval_already_pending")).toBe(true);
  });
  it("a new approval is created once the previous one is decided or expired", async () => {
    const { runtime, store } = setup({ txs: overBudget });
    await runtime.runAgent("alice", "budget_monitor", {});
    await runtime.decideApproval("alice", [...store._approvals.keys()][0], "REJECT");
    await runtime.runAgent("alice", "budget_monitor", {});
    expect(store._approvals.size).toBe(2);
  });
  it("user data isolation: another user's transactions are never visible", async () => {
    const { runtime, repo } = setup({ txs: overBudget });
    const r = await runtime.runAgent("bob", "budget_monitor", {});
    expect(r.output.result).toBe("no_budget");
    expect(repo.getTransactions.mock.calls.every(([u]) => u === "bob")).toBe(true);
  });
});

describe("permissions and validation", () => {
  const rogue = { label: "Rogue", inputSchema: z.object({}), allowedTools: ["get_month_summary"], run: async ({ callTool }) => callTool("update_budget", { amount: "99999" }) };
  it("an agent cannot call a tool outside its allow-list (even a consequential one)", async () => {
    const { runtime, repo, store } = setup({ extraAgents: { rogue } });
    const r = await runtime.runAgent("alice", "rogue", {});
    expect(r.status).toBe("FAILED");
    expect(r.error).toMatch(/not permitted/);
    expect(repo.updateBudget).not.toHaveBeenCalled();
    expect(store._approvals.size).toBe(0);
    expect(store._executions.get(r.executionId).steps.some((s) => s.status === "denied")).toBe(true);
  });
  it("tool input is validated and userId in input is ignored", async () => {
    const spy = defineTool({ name: "spy", inputSchema: z.object({ n: z.number() }), run: vi.fn(async (ctx, input) => ({ ctx: ctx.userId, input })) });
    const agent = { inputSchema: z.object({}), allowedTools: ["spy"], run: async ({ callTool }) => callTool("spy", { n: 1, userId: "bob" }) };
    const { runtime } = setup({ extraTools: [spy], extraAgents: { a: agent, b: { ...agent, run: async ({ callTool }) => callTool("spy", { n: "x" }) } } });
    const ok = await runtime.runAgent("alice", "a", {});
    expect(ok.output).toEqual({ ctx: "alice", input: { n: 1 } });
    expect((await runtime.runAgent("alice", "b", {})).status).toBe("FAILED");
  });
  it("update_budget rejects bad amounts at approval time too", async () => {
    const { runtime, store } = setup({ txs: overBudget });
    await runtime.runAgent("alice", "budget_monitor", {});
    const a = [...store._approvals.values()][0];
    a.payload = { amount: "-5" };
    await expect(runtime.decideApproval("alice", a.id, "APPROVE")).rejects.toThrow();
  });
  it("unknown agents and invalid agent input are rejected", async () => {
    const { runtime } = setup();
    await expect(runtime.runAgent("alice", "nope", {})).rejects.toThrow(/Unknown agent/);
    await expect(runtime.runAgent("alice", "financial_analyst", { month: "12/2026" })).rejects.toThrow();
  });
});

describe("reliability", () => {
  const flaky = (failures, retryable = true) => {
    let n = 0;
    return { inputSchema: z.object({}), allowedTools: [], run: async () => { if (n++ < failures) throw retryable ? new RetryableError("503") : new Error("boom"); return { ok: true, calls: n }; } };
  };
  it("keeps a same-run approval pending when a retry reuses it", async () => {
    let calls = 0;
    const retryAfterApproval = {
      inputSchema: z.object({}),
      allowedTools: ["update_budget"],
      run: async ({ callTool }) => {
        const result = await callTool("update_budget", { amount: "123.00" });
        if (calls++ === 0) throw new RetryableError("temporary failure after approval creation");
        return result;
      },
    };
    const { runtime, store } = setup({ txs: overBudget, extraAgents: { retryAfterApproval } });
    const result = await runtime.runAgent("alice", "retryAfterApproval", {});
    expect(result).toMatchObject({ status: "AWAITING_APPROVAL", attempts: 2 });
    expect(store._approvals.size).toBe(1);
    expect(store._executions.get(result.executionId).status).toBe("AWAITING_APPROVAL");
    expect(store._executions.get(result.executionId).steps.some((step) => step.status === "approval_already_pending")).toBe(true);
  });
  it("retries transient failures with backoff, then succeeds", async () => {
    const sleep = vi.fn(async () => {});
    const { runtime, store } = setup({ extraAgents: { flaky: flaky(2) }, runtimeOpts: { sleep } });
    const r = await runtime.runAgent("alice", "flaky", {});
    expect(r).toMatchObject({ status: "SUCCEEDED", attempts: 3 });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000]);
    expect(store._executions.get(r.executionId).attempts).toBe(3);
  });
  it("gives up after maxAttempts and records the failure", async () => {
    const { runtime } = setup({ extraAgents: { flaky: flaky(99) } });
    expect(await runtime.runAgent("alice", "flaky", {})).toMatchObject({ status: "FAILED", attempts: 3 });
  });
  it("does not retry non-retryable errors and hides internal messages", async () => {
    const { runtime } = setup({ extraAgents: { flaky: flaky(99, false) } });
    const r = await runtime.runAgent("alice", "flaky", {});
    expect(r).toMatchObject({ status: "FAILED", attempts: 1, error: "Agent run failed" });
  });
});

describe("analyst and reporter agents", () => {
  const goodModel = () => ({ name: "fake", generate: async () => ({ text: JSON.stringify({ headline: "ok", summary: "You spent 1250.00 in 2026-12.", highlights: [{ text: "Spending was 1250.00.", evidenceKey: "summary.expense" }], recommendations: [], confidence: "medium" }), usage: { tokensIn: 100, tokensOut: 40 } }) });
  it("analyst stores a grounded AI insight and tracks token usage", async () => {
    const { runtime, repo, store } = setup({ txs: overBudget, model: goodModel() });
    const r = await runtime.runAgent("alice", "financial_analyst", {});
    expect(r.status).toBe("SUCCEEDED");
    expect(r.output).toMatchObject({ source: "ai", insightId: "ins1" });
    expect(repo.saveInsight).toHaveBeenCalledTimes(1);
    expect(store._executions.get(r.executionId)).toMatchObject({ tokensIn: 100, tokensOut: 40 });
  });
  it("analyst falls back to a deterministic insight when the model fabricates", async () => {
    const bad = { name: "fake", generate: async () => ({ text: JSON.stringify({ headline: "h", summary: "You spent 777777.00", highlights: [], recommendations: [], confidence: "low" }) }) };
    const { runtime } = setup({ txs: overBudget, model: bad });
    expect((await runtime.runAgent("alice", "financial_analyst", {})).output.source).toBe("deterministic");
  });
  it("reporter asks for approval and only emails the account owner after approval", async () => {
    const { runtime, mail, store } = setup({ txs: overBudget });
    const r = await runtime.runAgent("alice", "financial_reporter", { month: "2026-12" });
    expect(r.status).toBe("AWAITING_APPROVAL");
    expect(mail.send).not.toHaveBeenCalled();
    await runtime.decideApproval("alice", [...store._approvals.keys()][0], "APPROVE");
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(mail.send.mock.calls[0][0].to).toBe("alice@example.com");
  });
  it("send_report_email has no recipient parameter to abuse", () => {
    const t = tools.find((x) => x.name === "send_report_email");
    expect(Object.keys(t.inputSchema.shape)).toEqual(["month"]);
    expect(t.consequential).toBe(true);
  });
  it("only consequential tools can change financial settings or send email", () => {
    expect(tools.filter((t) => t.consequential).map((t) => t.name).sort()).toEqual(["send_report_email", "update_budget"]);
  });
});
