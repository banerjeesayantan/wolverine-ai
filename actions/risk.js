"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { toSafeError, NotFoundError } from "@/lib/errors";
import { idSchema } from "@/lib/validation/finance";

export async function listRiskAlerts() {
  const { user } = await requireUser();
  const rows = await db.riskAlert.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 50 });
  return rows.map((a) => ({ ...a, createdAt: a.createdAt.toISOString(), resolvedAt: a.resolvedAt?.toISOString() ?? null }));
}

export async function setAlertStatus(alertId, status) {
  try {
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId);
    const next = z.enum(["ACKNOWLEDGED", "RESOLVED"]).parse(status);
    const r = await db.riskAlert.updateMany({
      where: { id: idSchema.parse(alertId), userId: user.id },
      data: { status: next, resolvedAt: next === "RESOLVED" ? new Date() : null },
    });
    if (r.count !== 1) throw new NotFoundError("Alert not found");
    revalidatePath("/risk");
    return { success: true };
  } catch (error) {
    return { success: false, error: toSafeError(error, "setAlertStatus").message };
  }
}

export async function listAuditTrail(limit = 50) {
  const { user } = await requireUser();
  const take = Math.min(Math.max(Number.isInteger(limit) ? limit : 50, 1), 200);
  const rows = await db.transactionAudit.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take });
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

export async function getIntegrationHealth() {
  const { user } = await requireUser();
  const has = (k) => Boolean(process.env[k]);
  const provider = (process.env.AI_PROVIDER || "gemini").toLowerCase();
  const isAnthropic = provider === "anthropic" || provider === "claude";
  const isGemini = provider === "gemini";
  const aiConfigured = isAnthropic ? has("ANTHROPIC_API_KEY") : isGemini && has("GEMINI_API_KEY");
  const failedAgentRuns = await db.agentExecution.count({
    where: { userId: user.id, status: "FAILED", startedAt: { gt: new Date(Date.now() - 7 * 24 * 3600 * 1000) } },
  }).catch(() => null);

  return {
    services: [
      { name: "PostgreSQL (Prisma)", ok: has("DATABASE_URL"), detail: "DATABASE_URL" },
      { name: "Clerk authentication", ok: has("CLERK_SECRET_KEY") && has("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"), detail: "CLERK_SECRET_KEY, publishable key" },
      { name: "AI insights provider", ok: aiConfigured, detail: isAnthropic ? "ANTHROPIC_API_KEY" : isGemini ? "GEMINI_API_KEY" : "Unsupported AI_PROVIDER value" },
      { name: "Receipt scanning", ok: has("GEMINI_API_KEY"), detail: "GEMINI_API_KEY (Gemini receipt parser)" },
      { name: "Resend email", ok: has("RESEND_API_KEY") && (process.env.NODE_ENV !== "production" || has("EMAIL_FROM")), detail: "RESEND_API_KEY and verified EMAIL_FROM in production" },
      { name: "Sentry error monitoring", ok: has("SENTRY_DSN") && has("NEXT_PUBLIC_SENTRY_DSN"), detail: "SENTRY_DSN (server) and NEXT_PUBLIC_SENTRY_DSN (browser)" },
      { name: "Arcjet protection", ok: has("ARCJET_KEY"), detail: "ARCJET_KEY" },
      { name: "Inngest workflows", ok: process.env.NODE_ENV !== "production" || (has("INNGEST_SIGNING_KEY") && has("INNGEST_EVENT_KEY")), detail: "INNGEST_SIGNING_KEY and INNGEST_EVENT_KEY in production" },
    ],
    failedAgentRunsLast7Days: failedAgentRuns,
  };
}
