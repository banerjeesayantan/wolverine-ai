"use client";

import "./globals.css";
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function GlobalError({ error, reset }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body className="min-h-screen bg-ink-900 text-[#D5DAE3]">
        <main
          role="alert"
          className="mx-auto flex min-h-screen max-w-2xl flex-col items-start justify-center px-6 py-16"
        >
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">
            Wolverine AI
          </p>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[#EDEFF3]">
            We couldn’t load the workspace.
          </h1>
          <p className="mt-3 text-sm leading-6 text-[#A9B3C2]">
            An unexpected application error occurred. If you were saving a transaction
            or approving an agent action, check your recent activity before
            retrying. If the issue continues, contact support with the reference below.
          </p>
          {error?.digest && (
            <p className="mt-4 text-xs text-[#7F8A9B]">
              Reference: <code>{error.digest}</code>
            </p>
          )}
          <button
            type="button"
            onClick={() => reset()}
            className="mt-7 rounded bg-gold px-4 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-gold-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
