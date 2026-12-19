"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { agentLimiter } from "@/lib/arcjet";
import { toSafeError } from "@/lib/errors";
import { valuePortfolio, assertCurrency } from "@/services/fx/convert";
import { fetchRates } from "@/services/fx/provider";

export async function getFxOverview() {
  const { user } = await requireUser();
  const [accounts, rates] = await Promise.all([
    db.account.findMany({ where: { userId: user.id } }),
    db.exchangeRate.findMany({ orderBy: { asOf: "desc" }, take: 1000 }),
  ]);
  const portfolio = valuePortfolio(accounts.map((a) => ({ currency: a.currency, balance: a.balance.toString() })), user.baseCurrency, rates, new Date());
  const latest = new Map();
  for (const r of rates) { const k = `${r.base}/${r.quote}`; if (!latest.has(k)) latest.set(k, r); }
  return {
    baseCurrency: user.baseCurrency,
    portfolio: { ...portfolio, lines: portfolio.lines.map((l) => ({ ...l, rateAt: l.rateAt.toISOString() })) },
    rates: [...latest.values()].slice(0, 30).map((r) => ({ pair: `${r.base}/${r.quote}`, rate: r.rate.toString(), asOf: r.asOf.toISOString(), source: r.source })),
    currencies: [...new Set(accounts.map((a) => a.currency))],
  };
}

/** Pulls reference rates for the currencies this user actually holds. Stored with source and provider timestamp. */
export async function refreshRatesAction() {
  try {
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId, agentLimiter);
    const accounts = await db.account.findMany({ where: { userId: user.id }, select: { currency: true } });
    const foreign = [...new Set(accounts.map((a) => a.currency))].filter((c) => c !== user.baseCurrency);
    if (foreign.length === 0) return { success: true, data: { stored: 0 } };
    const rows = await fetchRates(user.baseCurrency, foreign);
    const r = await db.exchangeRate.createMany({ data: rows, skipDuplicates: true });
    revalidatePath("/fx");
    return { success: true, data: { stored: r.count } };
  } catch (error) {
    return { success: false, error: toSafeError(error, "refreshRatesAction").message };
  }
}

export async function updateBaseCurrency(code) {
  try {
    const { user } = await requireUser();
    const baseCurrency = assertCurrency(z.string().parse(code));
    await db.user.update({ where: { id: user.id }, data: { baseCurrency } });
    revalidatePath("/fx");
    revalidatePath("/command-center");
    return { success: true };
  } catch (error) {
    return { success: false, error: toSafeError(error, "updateBaseCurrency").message };
  }
}
