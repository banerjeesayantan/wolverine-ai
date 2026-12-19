"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { agentLimiter } from "@/lib/arcjet";
import { getAgentRuntime } from "@/lib/agents-runtime";
import { agents } from "@/services/agents/agents";
import { toSafeError } from "@/lib/errors";
import { idSchema } from "@/lib/validation/finance";

const agentName = z.enum(Object.keys(agents));

export async function runAgentAction(name, input = {}) {
  try {
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId, agentLimiter);
    const result = await getAgentRuntime().runAgent(user.id, agentName.parse(name), input);
    revalidatePath("/agents");
    revalidatePath("/risk");
    return { success: true, data: result };
  } catch (error) {
    return { success: false, error: toSafeError(error, "runAgentAction").message };
  }
}

export async function decideApprovalAction(approvalId, decision) {
  try {
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId);
    const result = await getAgentRuntime().decideApproval(user.id, idSchema.parse(approvalId), z.enum(["APPROVE", "REJECT"]).parse(decision));
    revalidatePath("/agents");
    revalidatePath("/dashboard");
    return { success: true, data: result };
  } catch (error) {
    return { success: false, error: toSafeError(error, "decideApprovalAction").message };
  }
}

export async function getAgentActivity() {
  const { user } = await requireUser();
  const [executions, approvals] = await Promise.all([
    db.agentExecution.findMany({ where: { userId: user.id }, orderBy: { startedAt: "desc" }, take: 20 }),
    db.agentApproval.findMany({ where: { userId: user.id, status: "PENDING", expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } }),
  ]);
  return {
    agents: Object.entries(agents).map(([key, a]) => ({ key, label: a.label, description: a.description, tools: a.allowedTools })),
    executions: executions.map((e) => ({ ...e, startedAt: e.startedAt.toISOString(), finishedAt: e.finishedAt?.toISOString() ?? null })),
    approvals: approvals.map((a) => ({ ...a, createdAt: a.createdAt.toISOString(), expiresAt: a.expiresAt.toISOString(), decidedAt: null })),
  };
}
