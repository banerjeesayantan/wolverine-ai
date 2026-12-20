"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { serializeDecimals } from "@/lib/serialize";
import { NotFoundError, toSafeError } from "@/lib/errors";
import { idSchema, parseIdList } from "@/lib/validation/finance";
import { deleteTransactionsForUser } from "@/services/transactions/ledger";

export async function getAccountWithTransactions(accountId) {
  const { user } = await requireUser();

  const account = await db.account.findFirst({
    where: { id: idSchema.parse(accountId), userId: user.id },
    include: {
      transactions: { where: { userId: user.id }, orderBy: { date: "desc" } },
      _count: { select: { transactions: true } },
    },
  });
  if (!account) return null;

  return {
    ...serializeDecimals(account),
    transactions: account.transactions.map(serializeDecimals),
  };
}

export async function bulkDeleteTransactions(transactionIds) {
  try {
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId);
    const ids = parseIdList(transactionIds);

    // Ownership filter, Decimal-safe balance reversal and delete all happen in one DB transaction.
    await deleteTransactionsForUser(db, user.id, ids);

    revalidatePath("/dashboard");
    revalidatePath("/account/[id]", "page");
    return { success: true };
  } catch (error) {
    return { success: false, error: toSafeError(error, "bulkDeleteTransactions").message };
  }
}

export async function updateDefaultAccount(accountId) {
  try {
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId);
    const id = idSchema.parse(accountId);

    // One transaction: verify ownership BEFORE clearing the old default, so a bad id
    // can never leave the user with no default account.
    const account = await db.$transaction(async (tx) => {
      const target = await tx.account.findFirst({ where: { id, userId: user.id } });
      if (!target) throw new NotFoundError("Account not found");
      await tx.account.updateMany({ where: { userId: user.id, isDefault: true }, data: { isDefault: false } });
      return tx.account.update({ where: { id, userId: user.id }, data: { isDefault: true } });
    });

    revalidatePath("/dashboard");
    return { success: true, data: serializeDecimals(account) };
  } catch (error) {
    return { success: false, error: toSafeError(error, "updateDefaultAccount").message };
  }
}
