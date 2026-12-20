import { D } from "@/lib/money";

// Minimal in-memory stand-in for the Prisma client, covering exactly the operations the
// ledger/recurring services use. $transaction rolls back every change if the callback throws.

const clone = (row) => ({ ...row });

function matches(row, where = {}) {
  return Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      if ("in" in cond) return cond.in.includes(value);
      if ("lte" in cond) return value != null && value <= cond.lte;
      return false;
    }
    if (cond === null) return value == null;
    if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
    return value === cond;
  });
}

function applyData(row, data) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "increment" in v) row[k] = k === "version" ? (row[k] ?? 0) + Number(v.increment) : new D(row[k]).plus(new D(v.increment));
    else if (v !== undefined) row[k] = k === "amount" ? new D(v) : v;
  }
}

export function createFakeDb({ accounts = [], transactions = [] } = {}) {
  let store = { account: accounts.map(clone), transaction: transactions.map(clone), transactionAudit: [] };
  let nextId = 1;
  const failOn = { value: null };

  const table = (name) => ({
    findFirst: async ({ where }) => { const r = store[name].find((x) => matches(x, where)); return r ? clone(r) : null; }, // copy, like Prisma
    findMany: async ({ where } = {}) => store[name].filter((r) => matches(r, where)).map(clone),
    create: async ({ data }) => {
      if (failOn.value === `${name}.create`) throw new Error("injected failure");
      const row = { id: `gen-${nextId++}`, status: "COMPLETED", ...data };
      if (name === "transaction") { row.amount = new D(row.amount); row.version ??= 0; }
      store[name].push(row);
      return clone(row);
    },
    update: async ({ where, data }) => {
      const row = store[name].find((r) => matches(r, where));
      if (!row) throw new Error("Record to update not found");
      if (failOn.value === `${name}.update`) throw new Error("injected failure");
      applyData(row, data);
      return clone(row);
    },
    updateMany: async ({ where, data }) => {
      const rows = store[name].filter((r) => matches(r, where));
      rows.forEach((r) => applyData(r, data));
      return { count: rows.length };
    },
    deleteMany: async ({ where }) => {
      const keep = store[name].filter((r) => !matches(r, where));
      const count = store[name].length - keep.length;
      store[name] = keep;
      return { count };
    },
  });

  const db = {
    account: table("account"),
    transaction: table("transaction"),
    transactionAudit: table("transactionAudit"),
    $transaction: async (fn) => {
      const snapshot = { account: store.account.map(clone), transaction: store.transaction.map(clone), transactionAudit: store.transactionAudit.map(clone) };
      try {
        return await fn(db);
      } catch (e) {
        store = snapshot; // rollback
        throw e;
      }
    },
    // test helpers
    _failOn: (v) => { failOn.value = v; },
    _all: (name) => store[name].map(clone),
    _balance: (id) => new D(store.account.find((a) => a.id === id).balance),
  };
  return db;
}

export const acct = (id, userId, balance = "1000.00") => ({ id, userId, balance: new D(balance), name: id });
export const txn = (o) => ({ status: "COMPLETED", isRecurring: false, lastProcessed: null, nextRecurringDate: null, version: 0, ...o, amount: new D(o.amount) });
