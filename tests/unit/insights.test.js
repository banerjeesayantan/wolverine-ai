import { describe, it, expect } from "vitest";
import { buildEvidence, validateNarrative, findUngroundedNumbers, generateInsight, deterministicNarrative, flattenEvidence, buildPrompt } from "@/services/ai/insights";
import { monthlySummary, budgetStatus } from "@/services/analytics/engine";

const txs = [
  { id: "1", type: "INCOME", amount: "3000.00", date: new Date("2026-12-01T00:00:00Z"), category: "salary" },
  { id: "2", type: "EXPENSE", amount: "900.30", date: new Date("2026-12-02T00:00:00Z"), category: "housing" },
];
const evidence = buildEvidence({
  month: "2026-12", summary: monthlySummary(txs, "2026-12"),
  cashFlow: [{ month: "2026-12", income: "3000.00", expense: "900.30", net: "2099.70" }],
  budget: budgetStatus("1000", "900.30"),
});
const good = {
  headline: "December net is 2099.70",
  summary: "You earned 3000.00 and spent 900.30 in 2026-12, leaving 2099.70.",
  highlights: [{ text: "Housing was 100% of expenses.", evidenceKey: "topCategories[0]" }],
  recommendations: [{ action: "Watch your budget.", rationale: "Budget is 90.03% used.", evidenceKey: "budget" }],
  confidence: "high",
};
const model = (obj, raw) => ({ name: "fake", generate: async () => ({ text: raw ?? JSON.stringify(obj), usage: { tokensIn: 10, tokensOut: 5 } }) });

describe("grounding", () => {
  it("accepts a narrative whose figures all come from the evidence", () => {
    expect(validateNarrative(good, evidence).confidence).toBe("high");
  });
  it("rejects invented figures", () => {
    expect(() => validateNarrative({ ...good, summary: "You spent 5000.00 this month." }, evidence)).toThrow(/not in the verified data: 5000.00/);
    expect(findUngroundedNumbers(["balance is 12,345.67"], evidence)).toEqual(["12,345.67"]);
  });
  it("accepts rounding of evidence values and small counts, rejects other small numbers", () => {
    expect(findUngroundedNumbers(["about 900 spent", "over the last 3 months"], evidence)).toEqual([]);
    expect(findUngroundedNumbers(["you have 7 dollars"], evidence)).toEqual(["7"]);
  });
  it("rejects citations of evidence that does not exist", () => {
    expect(() => validateNarrative({ ...good, highlights: [{ text: "x", evidenceKey: "balances.secret" }] }, evidence)).toThrow(/unknown evidence/);
  });
  it("rejects wrong shapes and enums", () => {
    expect(() => validateNarrative({ ...good, confidence: "certain" }, evidence)).toThrow(/schema/);
    expect(() => validateNarrative({ headline: "x" }, evidence)).toThrow(/schema/);
  });
  it("flattens evidence into citable keys", () => {
    expect(flattenEvidence(evidence)["summary.expense"]).toBe("900.30");
  });
});

describe("generateInsight", () => {
  it("returns validated AI output with usage", async () => {
    const r = await generateInsight({ evidence, model: model(good) });
    expect(r.source).toBe("ai");
    expect(r.usage).toEqual({ tokensIn: 10, tokensOut: 5 });
  });
  it("tolerates fenced JSON", async () => {
    expect((await generateInsight({ evidence, model: model(null, "```json\n" + JSON.stringify(good) + "\n```") })).source).toBe("ai");
  });
  it("falls back to the deterministic narrative on fabricated numbers", async () => {
    const r = await generateInsight({ evidence, model: model({ ...good, summary: "You saved 99999.00" }) });
    expect(r.source).toBe("deterministic");
    expect(r.fallbackReason).toMatch(/not in the verified data/);
    expect(() => validateNarrative(r.narrative, evidence)).not.toThrow(); // fallback is itself grounded
  });
  it("falls back on malformed output, model errors, and missing model", async () => {
    expect((await generateInsight({ evidence, model: model(null, "not json at all") })).source).toBe("deterministic");
    expect((await generateInsight({ evidence, model: { name: "x", generate: async () => { throw new Error("503"); } } })).source).toBe("deterministic");
    expect((await generateInsight({ evidence, model: null })).fallbackReason).toBe("AI not configured");
  });
  it("prompt embeds the verified data and the anti-fabrication rules", () => {
    const p = buildPrompt(evidence);
    expect(p).toMatch(/Never calculate, estimate or invent/);
    expect(p).toContain("900.30");
  });
  it("deterministic narrative reflects budget and anomalies", () => {
    const e = { ...evidence, budget: budgetStatus("1000", "1200"), anomalies: [{ category: "food", amount: "400.00", typicalAmount: "20.00", date: "2026-12-10" }] };
    const n = deterministicNarrative(e);
    expect(n.recommendations.map((r) => r.evidenceKey)).toEqual(["budget", "anomalies"]);
  });
});
