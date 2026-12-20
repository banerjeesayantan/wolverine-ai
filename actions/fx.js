"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/prisma";
import { requireUser } from "@/lib/auth/require-user";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { agentLimiter } from "@/lib/arcjet";
import { AppError, toSafeError } from "@/lib/errors";
import { toDecimal } from "@/lib/money";
import { valuePortfolio, assertCurrency, pickRate } from "@/services/fx/convert";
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
    const { user, clerkUserId } = await requireUser();
    await enforceRateLimit(clerkUserId);
    const baseCurrency = assertCurrency(z.string().parse(code));
    if (baseCurrency === user.baseCurrency) return { success: true };

    const budget = await db.budget.findUnique({ where: { userId: user.id } });
    let conversionRate = null;
    if (budget && budget.currency !== baseCurrency) {
      let rates = await db.exchangeRate.findMany({
        where: {
          OR: [
            { base: budget.currency, quote: baseCurrency },
            { base: baseCurrency, quote: budget.currency },
          ],
        },
        orderBy: { asOf: "desc" },
      });

      try {
        conversionRate = pickRate(rates, budget.currency, baseCurrency, new Date()).rate;
      } catch {
        try {
          const freshRates = await fetchRates(budget.currency, [baseCurrency]);
          if (!freshRates.length) throw new Error("No rate returned");
          await db.exchangeRate.createMany({ data: freshRates, skipDuplicates: true });
          rates = await db.exchangeRate.findMany({
            where: {
              OR: [
                { base: budget.currency, quote: baseCurrency },
                { base: baseCurrency, quote: budget.currency },
              ],
            },
            orderBy: { asOf: "desc" },
          });
          conversionRate = pickRate(rates, budget.currency, baseCurrency, new Date()).rate;
        } catch {
          throw new AppError(
            "A fresh exchange rate is required before changing reporting currency while a budget exists. Refresh FX rates and try again.",
            "FX_RATE_UNAVAILABLE",
            409
          );
        }
      }
    }

    await db.$transaction(async (tx) => {
      const currentBudget = await tx.budget.findUnique({ where: { userId: user.id } });
      if (currentBudget && currentBudget.currency !== baseCurrency) {
        if (!conversionRate || currentBudget.currency !== budget?.currency) {
          throw new AppError("The budget changed while updating currency. Please retry.", "BUDGET_CHANGED", 409);
        }
        const convertedAmount = toDecimal(currentBudget.amount)
          .times(conversionRate)
          .toDecimalPlaces(2)
          .toFixed(2);
        await tx.budget.update({
          where: { userId: user.id },
          data: { amount: convertedAmount, currency: baseCurrency },
        });
      } else if (currentBudget) {
        await tx.budget.update({
          where: { userId: user.id },
          data: { currency: baseCurrency },
        });
      }

      await tx.user.update({ where: { id: user.id }, data: { baseCurrency } });
    });

    revalidatePath("/fx");
    revalidatePath("/command-center");
    revalidatePath("/dashboard");
    revalidatePath("/settings");
    return { success: true };
  } catch (error) {
    return { success: false, error: toSafeError(error, "updateBaseCurrency").message };
  }
}
