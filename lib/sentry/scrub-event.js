/**
 * Keep financial records, identifiers, and credentials out of telemetry.
 * Sentry is for stack traces and request performance, not transaction payloads.
 */
export function scrubSentryEvent(event) {
  if (!event || typeof event !== "object") return event;

  delete event.user;
  delete event.extra;

  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;

    if (typeof event.request.url === "string") {
      try {
        const url = new URL(event.request.url);
        url.search = "";
        url.hash = "";
        url.pathname = url.pathname
          .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "/:id")
          .replace(/\/[A-Za-z0-9_-]{24,}/g, "/:id");
        event.request.url = url.toString();
      } catch {
        event.request.url = "[Filtered URL]";
      }
    }
  }

  if (event.contexts) {
    delete event.contexts.user;
    delete event.contexts.profile;
  }

  if (Array.isArray(event.breadcrumbs)) {
    event.breadcrumbs = event.breadcrumbs
      .filter((breadcrumb) => breadcrumb.category !== "console")
      .map((breadcrumb) => {
        if (breadcrumb.data) {
          delete breadcrumb.data.body;
          delete breadcrumb.data.headers;
          delete breadcrumb.data.cookies;
          delete breadcrumb.data.query;
        }
        return breadcrumb;
      });
  }

  return event;
}
