import { describe, it, expect } from "vitest";
import { createFakeDb, acct, txn } from "../helpers/fake-db";
import { transactionInputSchema } from "@/lib/validation/finance";
import { createTransactionForUser, updateTransactionForUser, deleteTransactionsForUser } from "@/services/transactions/ledger";

const input = (o = {}) => transactionInputSchema.parse({ type: "EXPENSE", amount: "10.00", date: "2026-12-01", accountId: "A1", category: "food", ...o });
const seed = () => createFakeDb({
  accounts: [acct("A1", "alice", "1000.00"), acct("A2", "alice", "500.00"), acct("B1", "bob", "9999.00")],
  transactions: [txn({ id: "T1", userId: "alice", accountId: "A1", type: "EXPENSE", amount: "100.00", category: "food", date: new Date() })],
});

describe("createTransactionForUser", () => {
  it("creates the transaction and adjusts the balance atomically", async () => {
    const db = seed();
    await createTransactionForUser(db, "alice", input({ amount: "0.10" }));
    await createTransactionForUser(db, "alice", input({ amount: "0.20", type: "INCOME" }));
    expect(db._balance("A1").toString()).toBe("1000.1"); // 1000 - 0.10 + 0.20, no float drift
    expect(db._all("transaction")).toHaveLength(3);
  });
  it("refuses another user's account", async () => {
    const db = seed();
    await expect(createTransactionForUser(db, "alice", input({ accountId: "B1" }))).rejects.toThrow(/Account not found/);
    expect(db._balance("B1").toString()).toBe("9999");
    expect(db._all("transaction")).toHaveLength(1);
  });
  it("rolls back the transaction row if the balance update fails", async () => {
    const db = seed();
    db._failOn("account.update");
    await expect(createTransactionForUser(db, "alice", input())).rejects.toThrow("injected failure");
    expect(db._all("transaction")).toHaveLength(1);
    expect(db._balance("A1").toString()).toBe("1000");
  });
  it("schedules the next date for recurring transactions", async () => {
    const db = seed();
    const t = await createTransactionForUser(db, "alice", input({ isRecurring: true, recurringInterval: "MONTHLY" }));
    expect(t.nextRecurringDate.toISOString().slice(0, 7)).toBe("2027-01");
  });
});

describe("updateTransactionForUser", () => {
  it("(regression) cannot move a transaction onto another user's account", async () => {
    const db = seed();
    await expect(updateTransactionForUser(db, "alice", "T1", input({ accountId: "B1" }))).rejects.toThrow(/Account not found/);
    expect(db._balance("B1").toString()).toBe("9999");
    expect(db._all("transaction")[0].accountId).toBe("A1");
  });
  it("cannot edit someone else's transaction", async () => {
    const db = seed();
    await expect(updateTransactionForUser(db, "bob", "T1", input({ accountId: "B1" }))).rejects.toThrow(/Transaction not found/);
  });
  it("applies only the delta on the same account", async () => {
    const db = seed();
    await updateTransactionForUser(db, "alice", "T1", input({ amount: "130.00" }));
    expect(db._balance("A1").toString()).toBe("970"); // 1000 - (130 - 100)
  });
  it("reverses on the old account and applies on the new one when the account changes", async () => {
    const db = seed();
    await updateTransactionForUser(db, "alice", "T1", input({ accountId: "A2", amount: "100.00" }));
    expect(db._balance("A1").toString()).toBe("1100"); // expense reversed
    expect(db._balance("A2").toString()).toBe("400");
  });
  it("handles a type flip (expense -> income)", async () => {
    const db = seed();
    await updateTransactionForUser(db, "alice", "T1", input({ type: "INCOME", amount: "100.00" }));
    expect(db._balance("A1").toString()).toBe("1200");
  });
});

describe("deleteTransactionsForUser", () => {
  it("(regression) restores balances with correct sign and ignores other users' ids", async () => {
    const db = createFakeDb({
      accounts: [acct("A1", "alice", "1000.00"), acct("B1", "bob", "50.00")],
      transactions: [
        txn({ id: "E1", userId: "alice", accountId: "A1", type: "EXPENSE", amount: "100.25" }),
        txn({ id: "I1", userId: "alice", accountId: "A1", type: "INCOME", amount: "40.00" }),
        txn({ id: "BX", userId: "bob", accountId: "B1", type: "EXPENSE", amount: "20.00" }),
      ],
    });
    const r = await deleteTransactionsForUser(db, "alice", ["E1", "I1", "BX", "E1"]);
    expect(r.deleted).toBe(2);
    expect(db._balance("A1").toString()).toBe("1060.25"); // +100.25 - 40.00
    expect(db._balance("B1").toString()).toBe("50");
    expect(db._all("transaction").map((t) => t.id)).toEqual(["BX"]);
  });
  it("is a no-op when nothing matches", async () => {
    expect((await deleteTransactionsForUser(seed(), "alice", ["nope"])).deleted).toBe(0);
  });
});

describe("updateTransactionForUser: recurring schedule", () => {
  const D0 = new Date("2026-01-01T00:00:00Z");
  const NEXT = new Date("2027-01-15T00:00:00Z"); // a schedule already advanced by earlier postings
  const recurringDb = () => createFakeDb({
    accounts: [acct("A1", "alice", "1000.00")],
    transactions: [txn({ id: "R1", userId: "alice", accountId: "A1", type: "EXPENSE", amount: "10.00", category: "bills", date: D0, isRecurring: true, recurringInterval: "MONTHLY", nextRecurringDate: NEXT })],
  });
  const rin = (o = {}) => input({ amount: "10.00", date: "2026-01-01T00:00:00Z", category: "bills", isRecurring: true, recurringInterval: "MONTHLY", ...o });

  it("(regression) editing only the amount keeps the advanced schedule", async () => {
    const db = recurringDb();
    const t = await updateTransactionForUser(db, "alice", "R1", rin({ amount: "12.00" }));
    expect(t.nextRecurringDate.toISOString()).toBe(NEXT.toISOString());
  });
  it("recomputes when the interval changes", async () => {
    const t = await updateTransactionForUser(recurringDb(), "alice", "R1", rin({ recurringInterval: "WEEKLY" }));
    expect(t.nextRecurringDate.toISOString().slice(0, 10)).toBe("2026-01-08");
  });
  it("recomputes when the date changes", async () => {
    const t = await updateTransactionForUser(recurringDb(), "alice", "R1", rin({ date: "2026-03-01T00:00:00Z" }));
    expect(t.nextRecurringDate.toISOString().slice(0, 10)).toBe("2026-04-01");
  });
  it("clears the schedule when recurring is turned off", async () => {
    const t = await updateTransactionForUser(recurringDb(), "alice", "R1", rin({ isRecurring: false, recurringInterval: undefined }));
    expect(t.isRecurring).toBe(false);
    expect(t.nextRecurringDate).toBeNull();
  });
});

