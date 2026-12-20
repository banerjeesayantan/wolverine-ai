import { request } from "@arcjet/next";
import aj from "@/lib/arcjet";
import { AppError, RateLimitError, ForbiddenError } from "@/lib/errors";

export async function enforceRateLimit(userId, limiter = aj, requested = 1) {
  if (!process.env.ARCJET_KEY) {
    if (process.env.NODE_ENV === "production") {
      throw new AppError("Rate limiting is not configured.", "RATE_LIMIT_UNAVAILABLE", 503);
    }
    return;
  }

  const activeLimiter = limiter ?? aj;
  if (!activeLimiter) {
    throw new AppError("Rate limiting is unavailable.", "RATE_LIMIT_UNAVAILABLE", 503);
  }

  const req = await request();
  const decision = await activeLimiter.protect(req, { userId, requested });
  if (decision.isDenied()) {
    if (decision.reason.isRateLimit()) throw new RateLimitError();
    throw new ForbiddenError();
  }
}
