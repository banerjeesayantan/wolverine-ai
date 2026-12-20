"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { serializeDecimals } from "@/lib/serialize";
import { toNumber } from "@/lib/money";
import { NotFoundError, toSafeError } from "@/lib/errors";
import { budgetAmountSchema, idSchema } from "@/lib/validation/finance";

export async function getCurrentBudget(accountId) {
  try {
    const { user } = await requireUser();
    const id = idSchema.parse(accountId);
    const account = await db.account.findFirst({ where: { id, userId: user.id }, select: { id: true } });
    if (!account) throw new NotFoundError("Account not found");

    const budget = await db.budget.findFirst({ where: { userId: user.id } });

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    const expenses = await db.transaction.aggregate({
      where: {
        userId: user.id,
        accountId: account.id,
        type: "EXPENSE",
        status: "COMPLETED",
        date: { gte: startOfMonth, lt: startOfNextMonth },
      },
      _sum: { amount: true },
    });

    return {
      budget: budget ? serializeDecimals(budget) : null,
      currentExpenses: expenses._sum.amount ? toNumber(expenses._sum.amount) : 0,
    };
  } catch (error) {
    throw toSafeError(error, "getCurrentBudget");
  }
}

export async function updateBudget(amount) {
  try {
    const { user } = await requireUser();
    const parsed = budgetAmountSchema.parse(amount);
    const value = parsed.toFixed(2);

    const budget = await db.budget.upsert({
      where: { userId: user.id },
      update: { amount: value },
      create: { userId: user.id, amount: value },
    });

    revalidatePath("/dashboard");
    revalidatePath("/command-center");
    return { success: true, data: serializeDecimals(budget) };
  } catch (error) {
    return { success: false, error: toSafeError(error, "updateBudget").message };
  }
}
