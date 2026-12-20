import arcjet, { tokenBucket } from "@arcjet/next";

const key = process.env.ARCJET_KEY;

const bucket = (refillRate, capacity) =>
  key
    ? arcjet({
        key,
        characteristics: ["userId"],
        rules: [tokenBucket({ mode: "LIVE", refillRate, interval: 3600, capacity })],
      })
    : null;

// General limiter for financial writes (accounts, transactions, budgets): 120/hour per user.
const aj = bucket(120, 120);
// Strict limiter for AI-backed endpoints (receipt scanning costs money): 10/hour per user.
export const receiptLimiter = bucket(10, 10);
// Agent runs call the AI model and may create alerts/approvals: 20/hour per user.
export const agentLimiter = bucket(20, 20);

export default aj;
