import arcjet, { tokenBucket } from "@arcjet/next";

const bucket = (refillRate, capacity) =>
  arcjet({
    key: process.env.ARCJET_KEY,
    characteristics: ["userId"], // tracked per Clerk userId
    rules: [tokenBucket({ mode: "LIVE", refillRate, interval: 3600, capacity })],
  });

// General limiter for financial writes (accounts, transactions, budgets): 120/hour per user.
const aj = bucket(120, 120);
// Strict limiter for AI-backed endpoints (receipt scanning costs money): 10/hour per user.
export const receiptLimiter = bucket(10, 10);

export default aj;
