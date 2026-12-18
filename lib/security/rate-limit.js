import { request } from "@arcjet/next";
import aj from "@/lib/arcjet";
import { RateLimitError, ForbiddenError } from "@/lib/errors";

export async function enforceRateLimit(userId, limiter = aj, requested = 1) {
  const req = await request();
  const decision = await limiter.protect(req, { userId, requested });
  if (decision.isDenied()) {
    if (decision.reason.isRateLimit()) throw new RateLimitError();
    throw new ForbiddenError();
  }
}
