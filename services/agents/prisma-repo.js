// Prisma implementation of the tools' `repo`. Every method takes userId and filters by it.
import { normalizeTransactions } from "@/services/fx/analytics";

export function createPrismaRepo(db) {
  const ratesFor = (baseCurrency, currencies) => {
    if (!currencies.length) return [];
    return db.exchangeRate.findMany({
      where: {
        OR: [
          { base: baseCurrency, quote: { in: currencies } },
          { base: { in: currencies }, quote: baseCurrency },
        ],
      },
      orderBy: { asOf: "desc" },
      take: 5000,
    });
  };
  return {
    async getTransactions(userId, { from, to }) {
      const [user, transactions] = await Promise.all([
        db.user.findUnique({ where: { id: userId }, select: { baseCurrency: true } }),
        db.transaction.findMany({
          where: { userId, status: "COMPLETED", date: { gte: from, lt: to } },
          include: { account: { select: { currency: true } } },
          orderBy: { date: "asc" },
        }),
      ]);
      if (!user) return [];
      const currencies = [...new Set(transactions.map((t) => t.account?.currency).filter((c) => c && c !== user.baseCurrency))];
      const rates = await ratesFor(user.baseCurrency, currencies);
      return normalizeTransactions(transactions, user.baseCurrency, rates, new Date());
    },

    async getBudget(userId) {
      const b = await db.budget.findFirst({ where: { userId } });
      return b ? { amount: b.amount.toString(), currency: b.currency } : null;
    },

    async getAccounts(userId) {
      const rows = await db.account.findMany({ where: { userId } });
      return rows.map((a) => ({ id: a.id, name: a.name, currency: a.currency, balance: a.balance.toString() }));
    },

    getUserSettings: (userId) => db.user.findUnique({ where: { id: userId }, select: { baseCurrency: true } }),

    async getRates(userId) {
      const user = await db.user.findUnique({
        where: { id: userId },
        select: { baseCurrency: true, accounts: { select: { currency: true } } },
      });
      if (!user) return [];
      const currencies = [...new Set(user.accounts.map((a) => a.currency).filter((c) => c !== user.baseCurrency))];
      return ratesFor(user.baseCurrency, currencies);
    },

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

    async updateBudget(userId, amount) {
      const user = await db.user.findUnique({ where: { id: userId }, select: { baseCurrency: true } });
      if (!user) throw new Error("User not found");
      return db.budget.upsert({
        where: { userId },
        update: { amount, currency: user.baseCurrency },
        create: { userId, amount, currency: user.baseCurrency },
      });
    },

    async getUserEmail(userId) {
      const u = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
      return u?.email ?? null;
    },
  };
}
