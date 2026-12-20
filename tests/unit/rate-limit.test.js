import { afterEach, describe, expect, it } from "vitest";
import { enforceRateLimit } from "@/lib/security/rate-limit";

const previousNodeEnv = process.env.NODE_ENV;
const previousArcjetKey = process.env.ARCJET_KEY;

afterEach(() => {
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;
  if (previousArcjetKey === undefined) delete process.env.ARCJET_KEY;
  else process.env.ARCJET_KEY = previousArcjetKey;
});

describe("Arcjet rate-limit configuration", () => {
  it("allows local development when Arcjet is not configured", async () => {
    delete process.env.ARCJET_KEY;
    process.env.NODE_ENV = "development";
    await expect(enforceRateLimit("local-user")).resolves.toBeUndefined();
  });

  it("fails closed in production when Arcjet is not configured", async () => {
    delete process.env.ARCJET_KEY;
    process.env.NODE_ENV = "production";
    await expect(enforceRateLimit("production-user")).rejects.toMatchObject({
      code: "RATE_LIMIT_UNAVAILABLE",
      status: 503,
    });
  });
});
