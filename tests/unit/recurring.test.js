import { describe, it, expect } from "vitest";
import { createFakeDb, acct, txn } from "../helpers/fake-db";
import { processRecurringTransaction } from "@/services/transactions/recurring";
import { isTransactionDue, calculateNextRecurringDate } from "@/services/transactions/recurrence";

const NOW = new Date("2026-12-18T00:00:00Z");
const template = (o = {}) => txn({
  id: "R1", userId: "alice", accountId: "A1", type: "EXPENSE", amount: "9.99", description: "Netflix",
  category: "entertainment", date: new Date("2026-11-18T00:00:00Z"), isRecurring: true, recurringInterval: "MONTHLY", nextRecurringDate: new Date("2026-12-18T00:00:00Z"), ...o,
});
const mkdb = (t = template()) => createFakeDb({ accounts: [acct("A1", "alice", "100.00")], transactions: [t] });

describe("isTransactionDue", () => {
  it("(regression) a never-processed transaction is NOT due until its scheduled date", () => {
    expect(isTransactionDue(template({ lastProcessed: null, nextRecurringDate: new Date("2027-01-01") }), NOW)).toBe(false);
  });
  it("is due once the date arrives; non-recurring never due", () => {
    expect(isTransactionDue(template(), NOW)).toBe(true);
    expect(isTransactionDue(template({ isRecurring: false }), NOW)).toBe(false);
    expect(isTransactionDue(template({ nextRecurringDate: null }), NOW)).toBe(false);
  });
  it("computes next dates", () => {
    expect(calculateNextRecurringDate(new Date("2026-12-18"), "WEEKLY").toISOString().slice(0, 10)).toBe("2026-12-25");
    expect(calculateNextRecurringDate(new Date("2026-12-18"), "NOPE")).toBeNull();
  });
  it("clamps short months without drifting from the original day", () => {
    const jan30 = new Date("2027-01-30T12:00:00Z");
    expect(calculateNextRecurringDate(jan30, "MONTHLY", 1).toISOString()).toBe("2027-02-28T12:00:00.000Z");
    expect(calculateNextRecurringDate(jan30, "MONTHLY", 2).toISOString()).toBe("2027-03-30T12:00:00.000Z");
  });
  it("preserves end-of-month and leap-day schedules", () => {
    const jan31 = new Date("2027-01-31T12:00:00Z");
    expect(calculateNextRecurringDate(jan31, "MONTHLY", 1).toISOString()).toBe("2027-02-28T12:00:00.000Z");
    expect(calculateNextRecurringDate(jan31, "MONTHLY", 2).toISOString()).toBe("2027-03-31T12:00:00.000Z");
    const leapDay = new Date("2024-02-29T12:00:00Z");
    expect(calculateNextRecurringDate(leapDay, "YEARLY", 1).toISOString()).toBe("2025-02-28T12:00:00.000Z");
    expect(calculateNextRecurringDate(leapDay, "YEARLY", 4).toISOString()).toBe("2028-02-29T12:00:00.000Z");
  });
  it("advances delayed jobs to the next future anchored occurrence", async () => {
    const { nextRecurringDateAfter } = await import("@/services/transactions/recurrence");
    expect(nextRecurringDateAfter(new Date("2027-01-30T12:00:00Z"), "MONTHLY", new Date("2027-03-15T12:00:00Z")).toISOString()).toBe("2027-03-30T12:00:00.000Z");
  });
});

describe("processRecurringTransaction", () => {
  it("posts once, updates balance and advances the schedule", async () => {
    const db = mkdb();
    const r = await processRecurringTransaction(db, { transactionId: "R1", userId: "alice", now: NOW });
    expect(r.status).toBe("processed");
    expect(db._balance("A1").toString()).toBe("90.01");
    const tpl = db._all("transaction").find((t) => t.id === "R1");
    expect(tpl.nextRecurringDate.toISOString().slice(0, 10)).toBe("2027-01-18");
    expect(db._all("transaction")).toHaveLength(2);
    const a = db._all("transactionAudit");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ action: "CREATE", actor: "system", userId: "alice" });
    expect(a[0].after.recurringSource).toBe("R1");
  });
  it("(regression) retries and duplicate events do not double-post", async () => {
    const db = mkdb();
    const results = await Promise.all([1, 2, 3].map(() => processRecurringTransaction(db, { transactionId: "R1", userId: "alice", now: NOW })));
    expect(results.filter((r) => r.status === "processed")).toHaveLength(1);
    expect(db._all("transaction")).toHaveLength(2);
    expect(db._balance("A1").toString()).toBe("90.01");
    const again = await processRecurringTransaction(db, { transactionId: "R1", userId: "alice", now: NOW });
    expect(again.status).toBe("skipped");
  });
  it("skips when not due, wrong user, or failed", async () => {
    expect((await processRecurringTransaction(mkdb(template({ nextRecurringDate: new Date("2027-02-01") })), { transactionId: "R1", userId: "alice", now: NOW })).status).toBe("skipped");
    expect((await processRecurringTransaction(mkdb(), { transactionId: "R1", userId: "bob", now: NOW })).status).toBe("skipped");
    expect((await processRecurringTransaction(mkdb(template({ status: "FAILED" })), { transactionId: "R1", userId: "alice", now: NOW })).status).toBe("skipped");
  });
  it("rolls back the schedule claim if posting fails, so the next retry can succeed", async () => {
    const db = mkdb();
    db._failOn("account.update");
    await expect(processRecurringTransaction(db, { transactionId: "R1", userId: "alice", now: NOW })).rejects.toThrow("injected failure");
    expect(db._all("transaction")).toHaveLength(1);
    expect(db._all("transaction")[0].nextRecurringDate.toISOString().slice(0, 10)).toBe("2026-12-18");
    db._failOn(null);
    expect((await processRecurringTransaction(db, { transactionId: "R1", userId: "alice", now: NOW })).status).toBe("processed");
  });
});
