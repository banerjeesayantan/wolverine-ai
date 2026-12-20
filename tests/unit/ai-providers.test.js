import { describe, it, expect, vi } from "vitest";
import { createAnthropicModel } from "@/services/ai/anthropic";
import { createAiModel } from "@/services/ai/provider";

describe("Anthropic Claude adapter", () => {
  it("is disabled when no server key is configured", () => {
    expect(createAnthropicModel({})).toBeNull();
  });

  it("sends a server-side Messages API request and normalizes text and usage", async () => {
    const fetchImpl = vi.fn(async (url, options) => ({
      ok: true,
      json: async () => ({
        content: [{ type: "text", text: '{"headline":"Grounded"}' }],
        usage: { input_tokens: 21, output_tokens: 8 },
      }),
    }));
    const model = createAnthropicModel({
      ANTHROPIC_API_KEY: "test-secret",
      ANTHROPIC_MODEL: "claude-test-model",
    }, fetchImpl);

    const result = await model.generate("verified evidence");
    expect(model.name).toBe("claude-test-model");
    expect(result).toEqual({
      text: '{"headline":"Grounded"}',
      usage: { tokensIn: 21, tokensOut: 8 },
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.anthropic.com/v1/messages",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "x-api-key": "test-secret",
          "anthropic-version": "2023-06-01",
        }),
      }),
    );
  });

  it("does not return provider response bodies on API errors", async () => {
    const model = createAnthropicModel(
      { ANTHROPIC_API_KEY: "test-secret" },
      async () => ({ ok: false, status: 429, text: async () => "sensitive provider detail" }),
    );
    await expect(model.generate("prompt")).rejects.toThrow("Anthropic request failed with status 429");
  });
});

describe("AI provider selection", () => {
  it("keeps Gemini as the default provider", () => {
    expect(createAiModel({})).toBeNull();
  });

  it("selects Claude when configured", () => {
    const model = createAiModel({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test-secret" }, vi.fn());
    expect(model.name).toBe("claude-sonnet-4-5");
  });

  it("rejects unknown provider names", () => {
    expect(() => createAiModel({ AI_PROVIDER: "unknown" })).toThrow(/Unsupported AI_PROVIDER/);
  });
});
