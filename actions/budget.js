"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { serializeDecimals } from "@/lib/serialize";
import { toNumber } from "@/lib/money";
import { toSafeError } from "@/lib/errors";
import { budgetAmountSchema } from "@/lib/validation/finance";
import { createPrismaRepo } from "@/services/agents/prisma-repo";
import { monthlySummary, monthKey } from "@/services/analytics/engine";

export async function getCurrentBudget() {
  try {
    const { user } = await requireUser();
    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

    const [budget, transactions] = await Promise.all([
      db.budget.findFirst({ where: { userId: user.id } }),
      createPrismaRepo(db).getTransactions(user.id, { from, to }),
    ]);
    const currentExpenses = monthlySummary(transactions, monthKey(now)).expense;

    return {
      budget: budget ? serializeDecimals(budget) : null,
      currentExpenses: toNumber(currentExpenses),
      fxMissingCount: transactions.filter((transaction) => transaction.fxMissing).length,
      currency: budget?.currency || user.baseCurrency,
    };
  } catch (error) {
    throw toSafeError(error, "getCurrentBudget");
  }
}

export async function updateBudget(amount) {
  try {
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId);
    const parsed = budgetAmountSchema.parse(amount);
    const value = parsed.toFixed(2);

    const budget = await db.budget.upsert({
      where: { userId: user.id },
      update: { amount: value, currency: user.baseCurrency },
      create: { userId: user.id, amount: value, currency: user.baseCurrency },
    });

    revalidatePath("/dashboard");
    revalidatePath("/command-center");
    return { success: true, data: serializeDecimals(budget) };
  } catch (error) {
    return { success: false, error: toSafeError(error, "updateBudget").message };
  }
}
