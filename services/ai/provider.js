import { createGeminiModel } from "./gemini";
import { createAnthropicModel } from "./anthropic";

/**
 * Select one server-side provider for the grounded insight pipeline.
 * Gemini remains the default. A missing key disables AI and preserves the
 * deterministic narrative fallback in generateInsight().
 */
export function createAiModel(env = process.env, fetchImpl = globalThis.fetch) {
  const provider = (env.AI_PROVIDER || "gemini").toLowerCase();
  if (provider === "gemini") return createGeminiModel(env);
  if (provider === "anthropic" || provider === "claude") return createAnthropicModel(env, fetchImpl);
  throw new Error(`Unsupported AI_PROVIDER: ${provider}`);
}
