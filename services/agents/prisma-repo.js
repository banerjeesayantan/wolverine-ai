// Prisma implementation of the tools' `repo`. Every method takes userId and filters by it.
export function createPrismaRepo(db) {
  return {
    getTransactions: (userId, { from, to }) =>
      db.transaction.findMany({ where: { userId, status: "COMPLETED", date: { gte: from, lt: to } }, orderBy: { date: "asc" } }),

    async getBudget(userId) {
      const b = await db.budget.findFirst({ where: { userId } });
      return b ? { amount: b.amount.toString() } : null;
    },

    async getAccounts(userId) {
      const rows = await db.account.findMany({ where: { userId } });
      return rows.map((a) => ({ id: a.id, name: a.name, currency: a.currency, balance: a.balance.toString() }));
    },

    getUserSettings: (userId) => db.user.findUnique({ where: { id: userId }, select: { baseCurrency: true } }),

    getRates: () => db.exchangeRate.findMany({ orderBy: { asOf: "desc" }, take: 1000 }),

    async saveAlert(userId, alert) {
      try {
        await db.riskAlert.create({ data: { userId, ...alert } });
        return { created: true };
      } catch (e) {
        if (e?.code === "P2002") return { created: false }; // unique (userId, dedupeKey): already raised
        throw e;
      }
    },

    saveInsight: (userId, { kind, period, evidence, narrative, model }) =>
      db.financialInsight.create({ data: { userId, kind, period, evidence, narrative, model }, select: { id: true } }),

    updateBudget: (userId, amount) =>
      db.budget.upsert({ where: { userId }, update: { amount }, create: { userId, amount } }),

    async getUserEmail(userId) {
      const u = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
      return u?.email ?? null;
    },
  };
}
