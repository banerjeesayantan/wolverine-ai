/**
 * Server-only Gemini REST adapter.
 *
 * Uses Google's supported generateContent REST endpoint directly so the
 * application is not coupled to the retired @google/generative-ai package.
 * Keep this module on the server: GEMINI_API_KEY must never reach the browser.
 */
export function createGeminiModel(env = process.env, fetchImpl = globalThis.fetch) {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (typeof fetchImpl !== "function") throw new Error("Server fetch is unavailable");

  const configuredModel = (env.GEMINI_MODEL || "").trim();
  // Gemini 2.5 Flash was retired on December 1, 2026. Migrate old deployment
  // settings automatically while preserving intentional custom model choices.
  const retiredModels = new Set(["gemini-2.5-flash", "gemini-2.5-pro"]);
  const name = !configuredModel || retiredModels.has(configuredModel)
    ? "gemini-3.8-flash"
    : configuredModel;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`;

  async function request(parts, { json = false } = {}) {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          ...(json ? { responseMimeType: "application/json" } : {}),
          thinkingConfig: { thinkingLevel: "LOW" },
        },
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      // Never return provider bodies: they may contain request details or sensitive data.
      throw new Error(`Gemini request failed with status ${response.status}`);
    }

    const data = await response.json();
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((part) => typeof part.text === "string")
      .map((part) => part.text)
      .join("\n")
      .trim();

    if (!text) throw new Error("Gemini returned no text content");

    const usage = data.usageMetadata
      ? {
          tokensIn: data.usageMetadata.promptTokenCount ?? null,
          tokensOut: data.usageMetadata.candidatesTokenCount ?? null,
        }
      : undefined;

    return { text, usage };
  }

  return {
    name,
    generate(prompt) {
      return request([{ text: String(prompt) }], { json: true });
    },
    generateFromImage(prompt, { data, mimeType }) {
      if (!data || !mimeType) throw new Error("A valid image and MIME type are required");
      return request([
        { text: String(prompt) },
        { inlineData: { data, mimeType } },
      ], { json: true });
    },
  };
}
