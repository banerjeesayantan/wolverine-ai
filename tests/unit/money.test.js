import { describe, it, expect } from "vitest";
import { D, parseMoneyInput, signedAmount, percentOf, toDecimal, sumDecimals } from "@/lib/money";

describe("money", () => {
  it("adds without floating point error (0.1 + 0.2 = 0.3)", () => {
    expect(sumDecimals(["0.1", "0.2"]).toString()).toBe("0.3");
    expect(0.1 + 0.2).not.toBe(0.3); // the bug Decimal avoids
  });
  it("accepts valid amounts", () => {
    expect(parseMoneyInput("12.34").toString()).toBe("12.34");
    expect(parseMoneyInput(5).toString()).toBe("5");
    expect(parseMoneyInput("-50.5", { allowNegative: true }).toString()).toBe("-50.5");
    expect(parseMoneyInput("0", { allowZero: true }).isZero()).toBe(true);
  });
  it.each(["", "abc", "1e5", "0x10", "12.345", "-5", "NaN", "Infinity", "1,000", "0", "9999999999999.00"])(
    "rejects invalid amount %j", (v) => expect(() => parseMoneyInput(v)).toThrow()
  );
  it("signs by transaction type", () => {
    expect(signedAmount("EXPENSE", "10.5").toString()).toBe("-10.5");
    expect(signedAmount("INCOME", "10.5").toString()).toBe("10.5");
    expect(() => signedAmount("TRANSFER", 1)).toThrow();
  });
  it("percentOf handles zero budget and rounds to 2dp", () => {
    expect(percentOf("80", "0")).toBe(0);
    expect(percentOf("1", "3")).toBe(33.33);
    expect(percentOf("85.5", "100")).toBe(85.5);
  });
  it("toDecimal rejects non-finite values", () => {
    expect(() => toDecimal(NaN)).toThrow();
    expect(new D("1.005").toDecimalPlaces(2).toString()).toBe("1.01"); // half-up, not binary float
  });
});
