import { toDecimal } from "@/lib/money";
import { pickRate } from "./convert";

/**
 * Convert account-currency transaction amounts into the user's reporting currency
 * for analytics only. Ledger amounts are never changed. The latest stored
 * reference rate is used consistently for the reporting snapshot; transactions
 * without a fresh usable rate are marked and excluded from aggregate analytics.
 */
export function normalizeTransactions(transactions, baseCurrency, rates, asOf = new Date()) {
  return transactions.map((transaction) => {
    const accountCurrency = transaction.account?.currency || transaction.currency || baseCurrency;
    const nativeAmount = toDecimal(transaction.amount);

    if (accountCurrency === baseCurrency) {
      return {
        ...transaction,
        amount: nativeAmount.toFixed(2),
        analyticsCurrency: baseCurrency,
        fxConverted: false,
        fxMissing: false,
      };
    }

    try {
      const { rate, asOf: rateAt } = pickRate(rates, accountCurrency, baseCurrency, asOf);
      return {
        ...transaction,
        amount: nativeAmount.times(rate).toDecimalPlaces(2).toFixed(2),
        analyticsCurrency: baseCurrency,
        fxConverted: true,
        fxRate: rate.toString(),
        fxRateAt: rateAt.toISOString(),
        fxMissing: false,
      };
    } catch (error) {
      return {
        ...transaction,
        analyticsCurrency: baseCurrency,
        fxMissing: true,
        fxMissingReason: error.message,
        accountCurrency,
      };
    }
  });
}
