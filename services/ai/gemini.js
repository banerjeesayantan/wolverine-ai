import { GoogleGenerativeAI } from "@google/generative-ai";

/** Adapter used by generateInsight(). Returns null when no key is configured. */
export function createGeminiModel(env = process.env) {
  if (!env.GEMINI_API_KEY) return null;
  const name = env.GEMINI_MODEL || "gemini-2.5-flash";
  const model = new GoogleGenerativeAI(env.GEMINI_API_KEY).getGenerativeModel({
    model: name,
    generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
  });
  return {
    name,
    async generate(prompt) {
      const result = await model.generateContent(prompt);
      const u = result.response.usageMetadata;
      return { text: result.response.text(), usage: u ? { tokensIn: u.promptTokenCount ?? null, tokensOut: u.candidatesTokenCount ?? null } : undefined };
    },
  };
}
