"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import Link from "next/link";

export default function WolverineError({ error, reset }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <section
      role="alert"
      className="mx-auto flex min-h-[55vh] max-w-2xl flex-col items-start justify-center py-16"
    >
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">
        Something went wrong
      </p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[#EDEFF3]">
        This part of Wolverine AI didn’t load.
      </h1>
      <p className="mt-3 max-w-xl text-sm leading-6 text-[#A9B3C2]">
        If you were saving a transaction or approving an agent action, check your
        recent activity before retrying. This helps avoid repeating an action.
      </p>
      {error?.digest && (
        <p className="mt-3 text-xs text-[#7F8A9B]">
          Reference: <code>{error.digest}</code>
        </p>
      )}
      <div className="mt-7 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded bg-gold px-4 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-gold-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
        >
          Try again
        </button>
        <Link
          href="/command-center"
          className="rounded border border-ink-500 px-4 py-2.5 text-sm text-[#EDEFF3] transition hover:border-gold hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
        >
          Go to Command Center
        </Link>
      </div>
    </section>
  );
}
