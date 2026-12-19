import { z } from "zod";
import { parseMoneyInput } from "@/lib/money";
import { ValidationError } from "@/lib/errors";
import { SUPPORTED_CURRENCIES } from "@/lib/currencies";

const moneyField = (opts) =>
  z.union([z.string(), z.number()]).transform((value, ctx) => {
    try {
      return parseMoneyInput(value, opts);
    } catch (e) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: e.message });
      return z.NEVER;
    }
  });

const id = z.string().trim().min(1).max(64);

export const RECEIPT_CATEGORIES = [
  "housing", "transportation", "groceries", "utilities", "entertainment", "food",
  "shopping", "healthcare", "education", "personal", "travel", "insurance",
  "gifts", "bills", "other-expense",
];

export const transactionInputSchema = z
  .object({
    type: z.enum(["INCOME", "EXPENSE"]),
    amount: moneyField(),
    description: z.string().trim().max(500).optional(),
    date: z.coerce.date(),
    accountId: id,
    category: z.string().trim().min(1).max(64),
    isRecurring: z.boolean().default(false),
    recurringInterval: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.isRecurring && !data.recurringInterval) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Recurring interval is required for recurring transactions",
        path: ["recurringInterval"],
      });
    }
  }); // unknown keys (userId, status, receiptUrl...) are stripped, never persisted

export const accountInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  type: z.enum(["CURRENT", "SAVINGS"]),
  balance: moneyField({ allowNegative: true, allowZero: true }),
  currency: z.enum(SUPPORTED_CURRENCIES).default("USD"),
  isDefault: z.boolean().default(false),
});

export const budgetAmountSchema = moneyField();

export const idSchema = id;
export const MAX_BULK_IDS = 500;
export const idListSchema = z.array(id).min(1).max(MAX_BULK_IDS);

/**
 * Bound the list size BEFORE handing it to zod (mitigates the zod <4.6.6 advisory on
 * memory use when validating oversized constrained arrays, without a breaking major upgrade).
 */
export function parseIdList(value) {
  if (!Array.isArray(value)) throw new ValidationError("A list of ids is required");
  if (value.length < 1 || value.length > MAX_BULK_IDS) {
    throw new ValidationError(`Select between 1 and ${MAX_BULK_IDS} items`);
  }
  return idListSchema.parse(value);
}

/** Whitelisted filters for transaction queries. Strict: unknown keys (e.g. userId) are rejected, not merged. */
export const transactionFilterSchema = z
  .object({
    accountId: id.optional(),
    type: z.enum(["INCOME", "EXPENSE"]).optional(),
    category: z.string().trim().min(1).max(64).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .strict();

export function buildTransactionWhere(userId, filters = {}) {
  const f = transactionFilterSchema.parse(filters);
  const where = { userId }; // userId is set first and can never be overridden by filters
  if (f.accountId) where.accountId = f.accountId;
  if (f.type) where.type = f.type;
  if (f.category) where.category = f.category;
  if (f.from || f.to) {
    where.date = {};
    if (f.from) where.date.gte = f.from;
    if (f.to) where.date.lte = f.to;
  }
  return where;
}
