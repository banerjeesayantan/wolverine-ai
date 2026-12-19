import { describe, it, expect } from "vitest";
import { transactionInputSchema, accountInputSchema, buildTransactionWhere, idListSchema, parseIdList } from "@/lib/validation/finance";

const base = { type: "EXPENSE", amount: "10.50", date: "2026-12-01", accountId: "a1", category: "food" };

describe("transaction validation", () => {
  it("parses a valid transaction and yields a Decimal amount", () => {
    const r = transactionInputSchema.parse({ ...base, amount: 10.5 });
    expect(r.amount.toString()).toBe("10.5");
    expect(r.isRecurring).toBe(false);
  });
  it("strips fields the client must not control", () => {
    const r = transactionInputSchema.parse({ ...base, userId: "evil", status: "FAILED", receiptUrl: "x", id: "forced" });
    expect(r).not.toHaveProperty("userId");
    expect(r).not.toHaveProperty("status");
    expect(r).not.toHaveProperty("id");
  });
  it("rejects bad amounts, dates, types", () => {
    expect(() => transactionInputSchema.parse({ ...base, amount: "-5" })).toThrow();
    expect(() => transactionInputSchema.parse({ ...base, amount: "1.999" })).toThrow();
    expect(() => transactionInputSchema.parse({ ...base, date: "not a date" })).toThrow();
    expect(() => transactionInputSchema.parse({ ...base, type: "TRANSFER" })).toThrow();
  });
  it("requires an interval for recurring transactions", () => {
    expect(() => transactionInputSchema.parse({ ...base, isRecurring: true })).toThrow(/interval/i);
    expect(transactionInputSchema.parse({ ...base, isRecurring: true, recurringInterval: "MONTHLY" }).recurringInterval).toBe("MONTHLY");
  });
});

describe("account validation", () => {
  it("allows negative opening balances (liabilities) but not garbage", () => {
    expect(accountInputSchema.parse({ name: "Card", type: "CURRENT", balance: "-250.00" }).balance.toString()).toBe("-250");
    expect(() => accountInputSchema.parse({ name: "", type: "CURRENT", balance: "1" })).toThrow();
    expect(() => accountInputSchema.parse({ name: "x", type: "BROKERAGE", balance: "1" })).toThrow();
    expect(accountInputSchema.parse({ name: "x", type: "CURRENT", balance: "1" }).currency).toBe("USD");
    expect(accountInputSchema.parse({ name: "x", type: "CURRENT", balance: "1", currency: "EUR" }).currency).toBe("EUR");
    expect(() => accountInputSchema.parse({ name: "x", type: "CURRENT", balance: "1", currency: "XYZ" })).toThrow();
  });
});

describe("user scoping (regression: caller-supplied userId override)", () => {
  it("rejects a userId filter instead of letting it override the session user", () => {
    expect(() => buildTransactionWhere("me", { userId: "someone-else" })).toThrow();
  });
  it("always pins userId to the authenticated user", () => {
    expect(buildTransactionWhere("me", { type: "EXPENSE", accountId: "a1" })).toEqual({ userId: "me", type: "EXPENSE", accountId: "a1" });
  });
  it("bounds bulk id lists", () => {
    expect(() => idListSchema.parse([])).toThrow();
    expect(() => idListSchema.parse(Array.from({ length: 501 }, (_, i) => `id${i}`))).toThrow();
  });
});

describe("parseIdList (bounded before zod)", () => {
  it("accepts a normal list", () => expect(parseIdList(["a", "b"])).toEqual(["a", "b"]));
  it("rejects non-arrays, empty and oversized lists without touching the schema", () => {
    expect(() => parseIdList("a")).toThrow(/list of ids/);
    expect(() => parseIdList(null)).toThrow();
    expect(() => parseIdList([])).toThrow(/between 1 and 500/);
    expect(() => parseIdList(new Array(100000).fill("x"))).toThrow(/between 1 and 500/);
  });
  it("still validates each id", () => expect(() => parseIdList(["ok", ""])).toThrow());
});

