import { describe, expect, it } from "vitest";
import { scrubSentryEvent } from "@/lib/sentry/scrub-event";

describe("scrubSentryEvent", () => {
  it("removes identity, request payloads, credentials, query strings and sensitive breadcrumbs", () => {
    const event = {
      user: { id: "user-123", email: "person@example.com" },
      extra: { transactionAmount: "999.99" },
      request: {
        url: "https://example.test/account/123e4567-e89b-12d3-a456-426614174000?token=secret",
        data: { amount: "999.99" },
        headers: { authorization: "Bearer secret", cookie: "session=secret" },
        cookies: { session: "secret" },
        query_string: "token=secret",
      },
      contexts: { user: { email: "person@example.com" }, runtime: { name: "node" } },
      breadcrumbs: [
        { category: "console", message: "transaction amount 999.99" },
        { category: "http", data: { url: "/account/123", body: "private", headers: { cookie: "secret" }, query: "token=secret" } },
      ],
    };

    expect(scrubSentryEvent(event)).toBe(event);
    expect(event.user).toBeUndefined();
    expect(event.extra).toBeUndefined();
    expect(event.request.data).toBeUndefined();
    expect(event.request.headers).toBeUndefined();
    expect(event.request.cookies).toBeUndefined();
    expect(event.request.query_string).toBeUndefined();
    expect(event.request.url).toBe("https://example.test/account/:id");
    expect(event.contexts.user).toBeUndefined();
    expect(event.contexts.runtime).toEqual({ name: "node" });
    expect(event.breadcrumbs).toHaveLength(1);
    expect(event.breadcrumbs[0].data).toEqual({ url: "/account/123" });
  });

  it("handles events without request or breadcrumb metadata", () => {
    const event = { message: "A safe application error" };
    expect(scrubSentryEvent(event)).toEqual(event);
  });
});
