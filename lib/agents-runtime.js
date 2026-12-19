import { db } from "@/lib/prisma";
import { createRuntime } from "@/services/agents/runtime";
import { createPrismaStore } from "@/services/agents/prisma-store";
import { createPrismaRepo } from "@/services/agents/prisma-repo";
import { tools } from "@/services/agents/tools";
import { agents } from "@/services/agents/agents";
import { createGeminiModel } from "@/services/ai/gemini";
import { sendEmail } from "@/lib/email/send-email";

/** Composition root: wires the pure runtime to Prisma, Gemini and Resend. */
export function getAgentRuntime() {
  return createRuntime({
    store: createPrismaStore(db),
    repo: createPrismaRepo(db),
    tools, agents,
    model: createGeminiModel(),
    email: { send: ({ to, subject, text }) => sendEmail({ to, subject, text }) },
  });
}
