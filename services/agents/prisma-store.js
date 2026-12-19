import { stable } from "./runtime";

// Prisma implementation of the runtime's `store`. Mirrors tests/helpers/fake-agent-store.js.
export function createPrismaStore(db) {
  return {
    createExecution: ({ userId, agent, input }) => db.agentExecution.create({ data: { userId, agent, input } }),

    updateExecution: (id, patch) =>
      db.agentExecution.update({
        where: { id },
        data: {
          status: patch.status,
          attempts: patch.attempts,
          steps: patch.steps,
          tokensIn: patch.tokensIn ?? undefined,
          tokensOut: patch.tokensOut ?? undefined,
          output: patch.output ?? undefined, // nullable Json: omit instead of writing JS null
          error: patch.error ?? undefined,
          finishedAt: patch.finishedAt === undefined ? undefined : patch.finishedAt,
        },
      }),

    appendStep: (id, step) =>
      db.$transaction(async (tx) => {
        const e = await tx.agentExecution.findUnique({ where: { id }, select: { steps: true } });
        await tx.agentExecution.update({ where: { id }, data: { steps: [...(e?.steps ?? []), step] } });
      }),

    async findPendingApproval(userId, action, payloadKey, now) {
      const rows = await db.agentApproval.findMany({ where: { userId, action, status: "PENDING", expiresAt: { gt: now } } });
      return rows.find((r) => stable(r.payload) === payloadKey) ?? null;
    },

    createApproval: ({ userId, executionId, action, payload, expiresAt }) =>
      db.agentApproval.create({ data: { userId, executionId, action, payload, expiresAt } }),

    getApproval: (userId, id) => db.agentApproval.findFirst({ where: { id, userId } }),

    // Compare-and-set: only a PENDING approval owned by this user can be decided, and only once.
    async decideApproval(userId, id, status, at) {
      const r = await db.agentApproval.updateMany({ where: { id, userId, status: "PENDING" }, data: { status, decidedAt: at } });
      return r.count === 1;
    },

    countPendingApprovals: (userId, executionId) => db.agentApproval.count({ where: { userId, executionId, status: "PENDING" } }),
  };
}
