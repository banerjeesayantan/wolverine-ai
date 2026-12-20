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

    // PostgreSQL JSONB concatenation is atomic. A read/modify/write here can
    // lose one of two approval decisions appended concurrently to the same run.
    appendStep: (id, step) =>
      db.$executeRaw`
        UPDATE "agent_executions"
        SET "steps" = COALESCE("steps", '[]'::jsonb) || ${JSON.stringify(step)}::jsonb
        WHERE "id" = ${id}
      `,

    findPendingApproval: (userId, action, payloadKey, now) =>
      db.agentApproval.findFirst({
        where: { userId, action, payloadKey, status: "PENDING", expiresAt: { gt: now } },
        orderBy: { createdAt: "asc" },
      }),

    async createApproval({ userId, executionId, action, payload, payloadKey, expiresAt, now }) {
      try {
        return await db.agentApproval.create({
          data: { userId, executionId, action, payload, payloadKey, expiresAt },
        });
      } catch (error) {
        // A concurrent run may win the partial unique pending-approval index.
        if (error?.code !== "P2002") throw error;
        const existing = await db.agentApproval.findFirst({
          where: { userId, action, payloadKey, status: "PENDING" },
          orderBy: { createdAt: "asc" },
        });
        if (!existing) throw error;
        if (existing.expiresAt <= now) {
          await db.agentApproval.updateMany({
            where: { id: existing.id, userId, status: "PENDING", expiresAt: { lte: now } },
            data: { status: "EXPIRED", decidedAt: now },
          });
          try {
            return await db.agentApproval.create({
              data: { userId, executionId, action, payload, payloadKey, expiresAt },
            });
          } catch (retryError) {
            if (retryError?.code !== "P2002") throw retryError;
            const winner = await db.agentApproval.findFirst({
              where: { userId, action, payloadKey, status: "PENDING", expiresAt: { gt: now } },
              orderBy: { createdAt: "asc" },
            });
            if (!winner) throw retryError;
            return { ...winner, reused: true };
          }
        }
        return { ...existing, reused: true };
      }
    },

    getApproval: (userId, id) => db.agentApproval.findFirst({ where: { id, userId } }),

    getExecution: (userId, id) => db.agentExecution.findFirst({ where: { id, userId } }),

    // Compare-and-set: only a PENDING approval owned by this user can be decided, and only once.
    async decideApproval(userId, id, status, at) {
      const expiresAt = status === "EXPIRED" ? { lte: at } : { gt: at };
      const r = await db.agentApproval.updateMany({
        where: { id, userId, status: "PENDING", expiresAt },
        data: { status, decidedAt: at },
      });
      return r.count === 1;
    },

    countPendingApprovals: (userId, executionId) => db.agentApproval.count({ where: { userId, executionId, status: "PENDING" } }),
  };
}
