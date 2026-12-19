"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { serializeDecimals } from "@/lib/serialize";
import { toSafeError } from "@/lib/errors";
import { accountInputSchema } from "@/lib/validation/finance";

export async function getUserAccounts() {
  const { user } = await requireUser();
  const accounts = await db.account.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { transactions: true } } },
  });
  return accounts.map(serializeDecimals);
}

export async function createAccount(data) {
  try {
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId);
    const input = accountInputSchema.parse(data);

    // Atomic: the "first account is default" decision and the create/unset happen together.
    const account = await db.$transaction(async (tx) => {
      const existingCount = await tx.account.count({ where: { userId: user.id } });
      const shouldBeDefault = existingCount === 0 ? true : input.isDefault;
      if (shouldBeDefault) {
        await tx.account.updateMany({ where: { userId: user.id, isDefault: true }, data: { isDefault: false } });
      }
      return tx.account.create({
        data: {
          name: input.name,
          type: input.type,
          balance: input.balance.toFixed(2),
          currency: input.currency,
          userId: user.id,
          isDefault: shouldBeDefault,
        },
      });
    });

    revalidatePath("/dashboard");
    return { success: true, data: serializeDecimals(account) };
  } catch (error) {
    return { success: false, error: toSafeError(error, "createAccount").message };
  }
}

export async function getDashboardData() {
  const { user } = await requireUser();
  const transactions = await db.transaction.findMany({
    where: { userId: user.id },
    orderBy: { date: "desc" },
  });
  return transactions.map(serializeDecimals);
}
