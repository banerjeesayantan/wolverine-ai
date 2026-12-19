import { z } from "zod";
import { D } from "@/lib/money";
import { RECEIPT_CATEGORIES } from "@/lib/validation/finance";
import { ValidationError } from "@/lib/errors";

const receiptSchema = z.object({
  amount: z.union([z.string(), z.number()]),
  date: z.union([z.string(), z.number()]).optional(),
  description: z.string().max(2000).optional(),
  merchantName: z.string().max(500).optional(),
  category: z.string().optional(),
});

/** Parse and validate Gemini's receipt output. Never trusts the model: bad shapes throw ValidationError. */
export function parseReceiptResponse(text, now = new Date()) {
  const cleaned = String(text ?? "").replace(/```(?:json)?/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) throw new ValidationError("Could not read the receipt. Please try a clearer image.");

  let raw;
  try {
    raw = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw new ValidationError("Could not read the receipt. Please try a clearer image.");
  }
  if (!raw || typeof raw !== "object" || Object.keys(raw).length === 0) {
    throw new ValidationError("This doesn't look like a receipt.");
  }

  const parsed = receiptSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError("Could not read the receipt. Please try a clearer image.");

  // Strip only currency symbols, thousands separators and spaces; anything else (including a minus sign) is rejected.
  const cleanedAmount = String(parsed.data.amount).replace(/[\s$€£¥₹,]/g, "");
  if (!/^\d+(\.\d+)?$/.test(cleanedAmount)) throw new ValidationError("Could not read a valid total from the receipt.");
  const amount = new D(cleanedAmount).toDecimalPlaces(2);
  if (amount.lte(0) || amount.gte("1e12")) throw new ValidationError("Could not read a valid total from the receipt.");

  let date = parsed.data.date ? new Date(parsed.data.date) : now;
  if (Number.isNaN(date.getTime()) || date.getTime() > now.getTime() + 24 * 3600 * 1000) date = now;

  const category = RECEIPT_CATEGORIES.includes(parsed.data.category) ? parsed.data.category : "other-expense";

  return {
    amount: amount.toNumber(), // display/form boundary only; the server action re-validates on save
    date,
    description: parsed.data.description?.trim() || undefined,
    merchantName: parsed.data.merchantName?.trim() || undefined,
    category,
  };
}
