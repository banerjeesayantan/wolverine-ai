/**
 * Anthropic Messages API adapter. Uses Node's server-side fetch so no browser
 * bundle or additional SDK dependency is required.
 */
export function createAnthropicModel(env = process.env, fetchImpl = globalThis.fetch) {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  if (typeof fetchImpl !== "function") throw new Error("Server fetch is unavailable");

  const name = env.ANTHROPIC_MODEL || "claude-sonnet-4-5";
  return {
    name,
    async generate(prompt) {
      const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: name,
          max_tokens: 1400,
          temperature: 0.2,
          messages: [{ role: "user", content: prompt }],
        }),
        signal: AbortSignal.timeout(20_000),
      });

      if (!response.ok) {
        // Do not expose provider response bodies or secrets in application errors.
        throw new Error(`Anthropic request failed with status ${response.status}`);
      }

      const data = await response.json();
      const text = Array.isArray(data.content)
        ? data.content.filter((part) => part.type === "text").map((part) => part.text).join("\n")
        : "";
      if (!text) throw new Error("Anthropic returned no text content");

      return {
        text,
        usage: data.usage
          ? { tokensIn: data.usage.input_tokens ?? null, tokensOut: data.usage.output_tokens ?? null }
          : undefined,
      };
    },
  };
}
