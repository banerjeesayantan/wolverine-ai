import { afterAll, describe, expect, it } from "vitest";
// End-to-end checks of the real services against a real database through Prisma.
// Runs in CI (PRISMA_INTEGRATION=1, after `prisma generate` and `prisma migrate deploy`) against a throwaway database.
// NOTE: written without the ability to execute Prisma in the authoring sandbox; first CI run is its first run.

const enabled = process.env.PRISMA_INTEGRATION === "1";
const run = enabled ? describe : describe.skip;

// Loaded lazily: importing @prisma/client throws when the client has not been generated,
// which would break `npm run test:integration` on machines that only run the SQL-level tests.
const load = async () => ({
  ...(await import("@/lib/prisma")),
  ...(await import("@/lib/validation/finance")),
  ...(await import("@/services/transactions/ledger")),
  ...(await import("@/services/transactions/recurring")),
  ...(await import("@/services/agents/runtime")),
  ...(await import("@/services/agents/prisma-store")),
  ...(await import("@/services/agents/prisma-repo")),
  ...(await import("@/services/agents/tools")),
  ...(await import("@/services/agents/agents")),
});
const M = enabled ? await load() : {};
const { db, transactionInputSchema, createTransactionForUser, updateTransactionForUser, deleteTransactionsForUser, processRecurringTransaction, createRuntime, createPrismaStore, createPrismaRepo, tools, agents } = M;

const tag = Math.random().toString(36).slice(2, 8);
const created = [];

const mkUser = async (name) => {
  const u = await db.user.create({ data: { clerkUserId: `it_${name}_${tag}`, email: `${name}_${tag}@example.test`, name } });
  created.push(u.id);
  return u;
};
const mkAccount = (userId, balance = "1000.00", currency = "USD") =>
  db.account.create({ data: { name: "Main", type: "CURRENT", balance, currency, userId } });
const input = (accountId, o = {}) =>
  transactionInputSchema.parse({ type: "EXPENSE", amount: "10.00", date: new Date(), accountId, category: "food", ...o });
const balanceOf = async (id) => (await db.account.findUnique({ where: { id } })).balance.toFixed(2);

// Force two service transactions to read the same initial row snapshot before
// either proceeds, making optimistic-lock race tests deterministic.
const withFirstReadBarrier = (method) => {
  let arrivals = 0;
  let release;
  const barrier = new Promise((resolve) => { release = resolve; });
  return {
    $transaction: (callback, options) => db.$transaction(async (tx) => {
      const transaction = new Proxy(tx.transaction, {
        get(target, property) {
          const member = Reflect.get(target, property);
          if (property === method) {
            return async (...args) => {
              const result = await member.apply(target, args);
              if (arrivals < 2) {
                arrivals += 1;
                if (arrivals === 2) release();
                await barrier;
              }
              return result;
            };
          }
          return typeof member === "function" ? member.bind(target) : member;
        },
      });
      const scoped = new Proxy(tx, {
        get(target, property) {
          if (property === "transaction") return transaction;
          const member = Reflect.get(target, property);
          return typeof member === "function" ? member.bind(target) : member;
        },
      });
      return callback(scoped);
    }, options),
  };
};

afterAll(async () => {
  if (!enabled) return;
  if (created.length) await db.user.deleteMany({ where: { id: { in: created } } }); // cascades to everything they own
  await db.$disconnect();
});

run("account invariants on a real database", () => {
  it("enforces at most one default account per user", async () => {
    const user = await mkUser("defaults");
    const first = await mkAccount(user.id);
    const second = await mkAccount(user.id, "500.00");

    await db.account.update({ where: { id: first.id }, data: { isDefault: true } });
    await expect(
      db.account.update({ where: { id: second.id }, data: { isDefault: true } })
    ).rejects.toMatchObject({ code: "P2002" });

    expect(await db.account.count({ where: { userId: user.id, isDefault: true } })).toBe(1);
  });
});

run("ledger on a real database", () => {
  it("25 concurrent creates give an exact balance, 25 transactions and 25 audit rows", async () => {
    const u = await mkUser("conc");
    const a = await mkAccount(u.id);
    await Promise.all(Array.from({ length: 25 }, () => createTransactionForUser(db, u.id, input(a.id, { amount: "0.10" }))));
    expect(await balanceOf(a.id)).toBe("997.50");
    expect(await db.transaction.count({ where: { accountId: a.id } })).toBe(25);
    expect(await db.transactionAudit.count({ where: { userId: u.id, action: "CREATE" } })).toBe(25);
  });

  it("serializes concurrent edits so only one balance delta is applied", async () => {
    const u = await mkUser("edit_race");
    const a = await mkAccount(u.id);
    const t = await createTransactionForUser(db, u.id, input(a.id, { amount: "100.00" }));
    const raceDb = withFirstReadBarrier("findFirst");
    const results = await Promise.allSettled([
      updateTransactionForUser(raceDb, u.id, t.id, input(a.id, { amount: "200.00" })),
      updateTransactionForUser(raceDb, u.id, t.id, input(a.id, { amount: "300.00" })),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const final = await db.transaction.findUnique({ where: { id: t.id } });
    expect(await balanceOf(a.id)).toBe((1000 - Number(final.amount)).toFixed(2));
    expect(await db.transactionAudit.count({ where: { transactionId: t.id, action: "UPDATE" } })).toBe(1);
  });

  it("serializes concurrent deletes so the account balance is reversed once", async () => {
    const u = await mkUser("delete_race");
    const a = await mkAccount(u.id);
    const t = await createTransactionForUser(db, u.id, input(a.id, { amount: "100.00" }));
    const raceDb = withFirstReadBarrier("findMany");
    const results = await Promise.allSettled([
      deleteTransactionsForUser(raceDb, u.id, [t.id]),
      deleteTransactionsForUser(raceDb, u.id, [t.id]),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(await balanceOf(a.id)).toBe("1000.00");
    expect(await db.transactionAudit.count({ where: { transactionId: t.id, action: "DELETE" } })).toBe(1);
  });

  it("refuses another user's account and writes nothing", async () => {
    const alice = await mkUser("alice");
    const bob = await mkUser("bob");
    const bobAcct = await mkAccount(bob.id, "50.00");
    await expect(createTransactionForUser(db, alice.id, input(bobAcct.id))).rejects.toThrow(/Account not found/);
    expect(await balanceOf(bobAcct.id)).toBe("50.00");
    expect(await db.transaction.count({ where: { accountId: bobAcct.id } })).toBe(0);
  });

  it("update across accounts, then delete, keeps balances right and records before/after", async () => {
    const u = await mkUser("move");
    const a1 = await mkAccount(u.id, "1000.00");
    const a2 = await mkAccount(u.id, "500.00");
    const t = await createTransactionForUser(db, u.id, input(a1.id, { amount: "100.00" }));
    expect(await balanceOf(a1.id)).toBe("900.00");
    await updateTransactionForUser(db, u.id, t.id, input(a2.id, { amount: "100.00" }));
    expect(await balanceOf(a1.id)).toBe("1000.00");
    expect(await balanceOf(a2.id)).toBe("400.00");
    const upd = await db.transactionAudit.findFirst({ where: { transactionId: t.id, action: "UPDATE" } });
    expect(upd.before.accountId).toBe(a1.id);
    expect(upd.after.accountId).toBe(a2.id);
    await deleteTransactionsForUser(db, u.id, [t.id]);
    expect(await balanceOf(a2.id)).toBe("500.00");
    expect(await db.transaction.count({ where: { id: t.id } })).toBe(0);
    expect(await db.transactionAudit.count({ where: { transactionId: t.id, action: "DELETE" } })).toBe(1); // history survives deletion
  });

  it("a failing audit write rolls the whole change back", async () => {
    const u = await mkUser("rollback");
    const a = await mkAccount(u.id);
    const faulty = {
      $transaction: (fn) => db.$transaction((tx) => fn(new Proxy(tx, { get: (t, p) => (p === "transactionAudit" ? { create: async () => { throw new Error("boom"); } } : t[p]) }))),
    };
    await expect(createTransactionForUser(faulty, u.id, input(a.id))).rejects.toThrow("boom");
    expect(await balanceOf(a.id)).toBe("1000.00");
    expect(await db.transaction.count({ where: { accountId: a.id } })).toBe(0);
  });
});

run("recurring transactions on a real database", () => {
  it("five concurrent workers post a due occurrence exactly once", async () => {
    const u = await mkUser("recurring");
    const a = await mkAccount(u.id);
    const tpl = await db.transaction.create({
      data: { type: "EXPENSE", amount: "9.99", description: "Netflix", date: new Date("2026-11-01T00:00:00Z"), category: "entertainment", userId: u.id, accountId: a.id,
        isRecurring: true, recurringInterval: "MONTHLY", nextRecurringDate: new Date("2026-12-01T00:00:00Z") },
    });
    const now = new Date("2026-12-18T00:00:00Z");
    const results = await Promise.all(Array.from({ length: 5 }, () => processRecurringTransaction(db, { transactionId: tpl.id, userId: u.id, now })));
    expect(results.filter((r) => r.status === "processed")).toHaveLength(1);
    expect(await balanceOf(a.id)).toBe("990.01");
    expect(await db.transaction.count({ where: { accountId: a.id, isRecurring: false } })).toBe(1);
    expect(await db.transactionAudit.count({ where: { userId: u.id, actor: "system" } })).toBe(1);
  });
});

run("agents on a real database", () => {
  it("budget monitor proposes once and deduplicates alerts per month and status", async () => {
    const u = await mkUser("agent");
    const a = await mkAccount(u.id);
    await db.budget.create({ data: { userId: u.id, amount: "100.00" } });
    await createTransactionForUser(db, u.id, input(a.id, { amount: "250.00", category: "housing" }));

    const runtime = createRuntime({ store: createPrismaStore(db), repo: createPrismaRepo(db), tools, agents, email: null, model: null });
    const r = await runtime.runAgent(u.id, "budget_monitor", {});
    expect(r.status).toBe("AWAITING_APPROVAL");
    expect(Number((await db.budget.findFirst({ where: { userId: u.id } })).amount)).toBe(100); // not changed by the agent

    const [approval] = await db.agentApproval.findMany({ where: { userId: u.id, status: "PENDING" } });
    expect(approval.action).toBe("update_budget");
    const outcomes = await Promise.allSettled([1, 2, 3].map(() => runtime.decideApproval(u.id, approval.id, "APPROVE")));
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect((await db.budget.findFirst({ where: { userId: u.id } })).amount.toFixed(2)).toBe("275.00");

    const again = await runtime.runAgent(u.id, "budget_monitor", {});
    expect(again.status).not.toBe("FAILED");

    // Approval raised the budget, so the same spending now creates a WARNING
    // instead of another OVERRUN. A later run in that same state must deduplicate.
    const alerts = await db.riskAlert.findMany({
      where: { userId: u.id },
      orderBy: { createdAt: "asc" },
      select: { type: true, dedupeKey: true },
    });
    expect(alerts).toHaveLength(2);
    expect(alerts.map((alert) => alert.type)).toEqual(["BUDGET_OVERRUN", "BUDGET_WARNING"]);
    expect(new Set(alerts.map((alert) => alert.dedupeKey)).size).toBe(2);

    const repeatedWarning = await runtime.runAgent(u.id, "budget_monitor", {});
    expect(repeatedWarning.status).not.toBe("FAILED");
    expect(await db.riskAlert.count({ where: { userId: u.id } })).toBe(2);

    const exec = await db.agentExecution.findUnique({ where: { id: r.executionId } });
    expect(exec.status).toBe("SUCCEEDED");
    expect(exec.steps.map((s) => s.tool)).toContain("create_risk_alert");
  });

  it("concurrent agent runs create only one pending approval for the same action and payload", async () => {
    const u = await mkUser("agent_race");
    const a = await mkAccount(u.id);
    await db.budget.create({ data: { userId: u.id, amount: "100.00" } });
    await createTransactionForUser(db, u.id, input(a.id, { amount: "250.00", category: "housing" }));

    const runtime = createRuntime({ store: createPrismaStore(db), repo: createPrismaRepo(db), tools, agents, email: null, model: null });
    const results = await Promise.all([
      runtime.runAgent(u.id, "budget_monitor", {}),
      runtime.runAgent(u.id, "budget_monitor", {}),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual(["AWAITING_APPROVAL", "SUCCEEDED"]);
    expect(await db.agentApproval.count({ where: { userId: u.id, status: "PENDING" } })).toBe(1);
  });

  it("concurrent approval decisions append execution steps without overwriting each other", async () => {
    const u = await mkUser("agent_steps");
    const execution = await db.agentExecution.create({
      data: { userId: u.id, agent: "financial_analyst", input: {} },
    });
    const store = createPrismaStore(db);
    await Promise.all([
      store.appendStep(execution.id, { tool: "update_budget", status: "executed" }),
      store.appendStep(execution.id, { tool: "send_report_email", status: "executed" }),
    ]);
    const saved = await db.agentExecution.findUnique({ where: { id: execution.id } });
    expect(saved.steps.map((step) => step.tool).sort()).toEqual(["send_report_email", "update_budget"]);
  });

  it("repo methods are isolated per user", async () => {
    const x = await mkUser("iso_x");
    const y = await mkUser("iso_y");
    const ax = await mkAccount(x.id);
    await createTransactionForUser(db, x.id, input(ax.id));
    const repo = createPrismaRepo(db);
    const range = { from: new Date(Date.now() - 86400000), to: new Date(Date.now() + 86400000) };
    expect((await repo.getTransactions(x.id, range)).length).toBe(1);
    expect(await repo.getTransactions(y.id, range)).toEqual([]);
    expect(await repo.getAccounts(y.id)).toEqual([]);
  });
});
