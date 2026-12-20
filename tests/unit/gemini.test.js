import { describe, expect, it, vi } from "vitest";
import { createGeminiModel } from "@/services/ai/gemini";

const okResponse = (text = "AI explanation", usageMetadata = { promptTokenCount: 12, candidatesTokenCount: 7 }) => ({
  ok: true,
  json: async () => ({
    candidates: [{ content: { parts: [{ text }] } }],
    usageMetadata,
  }),
});

describe("Gemini REST adapter", () => {
  it("is disabled when no server API key is configured", () => {
    expect(createGeminiModel({})).toBeNull();
  });

  it("uses the supported default model and returns text with token usage", async () => {
    const fetchImpl = vi.fn(async () => okResponse());
    const model = createGeminiModel({ GEMINI_API_KEY: "server-test-key" }, fetchImpl);

    expect(model.name).toBe("gemini-3.8-flash");
    await expect(model.generate("Explain the verified figures")).resolves.toEqual({
      text: "AI explanation",
      usage: { tokensIn: 12, tokensOut: 7 },
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-goog-api-key": "server-test-key" }),
        body: expect.stringContaining('"responseMimeType":"application/json"'),
      }),
    );
  });

  it("respects an explicitly configured model", () => {
    const model = createGeminiModel({
      GEMINI_API_KEY: "server-test-key",
      GEMINI_MODEL: "gemini-test-model",
    }, vi.fn());
    expect(model.name).toBe("gemini-test-model");
  });

  it("upgrades retired Gemini 2.5 deployment settings to the supported default", () => {
    const model = createGeminiModel({
      GEMINI_API_KEY: "server-test-key",
      GEMINI_MODEL: "gemini-2.5-flash",
    }, vi.fn());
    expect(model.name).toBe("gemini-3.8-flash");
  });

  it("sends receipt images as inline multimodal input and requests JSON", async () => {
    const fetchImpl = vi.fn(async () => okResponse('{"amount":12.5}'));
    const model = createGeminiModel({ GEMINI_API_KEY: "server-test-key" }, fetchImpl);

    await expect(model.generateFromImage("Read this receipt", {
      data: "base64-image-data",
      mimeType: "image/jpeg",
    })).resolves.toMatchObject({ text: '{"amount":12.5}' });

    const request = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(request.contents[0].parts).toEqual([
      { text: "Read this receipt" },
      { inlineData: { data: "base64-image-data", mimeType: "image/jpeg" } },
    ]);
    expect(request.generationConfig.responseMimeType).toBe("application/json");
  });

  it("does not leak provider response bodies on API errors", async () => {
    const model = createGeminiModel(
      { GEMINI_API_KEY: "server-test-key" },
      async () => ({ ok: false, status: 429, text: async () => "private provider response" }),
    );

    const error = await model.generate("prompt").catch((caught) => caught);
    expect(error.message).toBe("Gemini request failed with status 429");
    expect(error.message).not.toContain("private provider response");
  });

  it("rejects empty model output instead of passing it to callers", async () => {
    const model = createGeminiModel(
      { GEMINI_API_KEY: "server-test-key" },
      async () => ({ ok: true, json: async () => ({ candidates: [] }) }),
    );
    await expect(model.generate("prompt")).rejects.toThrow("Gemini returned no text content");
  });
});
