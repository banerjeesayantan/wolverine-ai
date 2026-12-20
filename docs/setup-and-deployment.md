# Setup and deployment

## Environment variables

See `.env.example`. `AI_PROVIDER` defaults to `gemini`; set it to `anthropic` to use Claude. The selected provider key must be configured. Server-only secrets (`CLERK_SECRET_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `ARCJET_KEY`, `DATABASE_URL`, Inngest keys) must never be prefixed `NEXT_PUBLIC_`. Only `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and the Clerk URL settings are public.

## Database migration (do this deliberately)

The repository includes a reviewed additive migration that brings the original finance schema up to the current Wolverine AI schema, including FX, audit, risk, agent execution and approval tables.

1. Point `DATABASE_URL` and `DIRECT_URL` at a **development or disposable test database**.
2. Run `npx prisma generate`.
3. Run `npx prisma migrate deploy` to apply the checked-in migration history. Do not use `prisma db push` as a substitute for migration history.
4. For future schema changes, use `npx prisma migrate dev --name <descriptive_name>` against a development database, inspect the generated SQL, and commit the migration with the matching schema change.
5. For production, take a database backup first, then run `npx prisma migrate deploy` as a controlled release step. The application build does not run migrations.

The Wolverine AI migrations are additive: existing account currency values are initialized to USD, the user's reporting currency defaults to USD, transaction FX fields are nullable, budget currency is recorded explicitly, and the new feature tables are created without deleting financial records. Existing budgets are assigned the user's current reporting currency. A partial unique index preserves the single-default-account invariant; if legacy data contains multiple defaults, the oldest default is retained. Confirm the user's intended currency before relying on the USD default for pre-existing accounts.

## Vercel

1. Import the repository; framework preset Next.js; install command `npm install --legacy-peer-deps`.
2. Add every variable from `.env.example` for Production (and Preview if used).
3. Clerk: configure both `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`, add your production domain in the Clerk dashboard, and set the sign-in/up URLs. This app uses no Clerk webhooks; the local user row is race-safely upserted on first authenticated request.
4. Inngest: create an app, set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY`, then sync the app URL `https://<your-domain>/api/inngest`. This registers recurring transaction processing, monthly report approval requests, daily budget monitoring, and weekday FX refresh. Monthly report emails and consequential budget changes remain approval-gated; the legacy duplicate budget-email and direct-AI report jobs have been removed.
5. Arcjet: set `ARCJET_KEY`. Protected financial mutations fail closed with HTTP 503 in production if Arcjet is missing. Confirm monitoring requests (Inngest) are not blocked by the bot rule.
6. Resend: verify a sending domain and set `EMAIL_FROM` to an address on it. Production email is disabled unless both `RESEND_API_KEY` and `EMAIL_FROM` are configured.

## Webhooks and endpoints

| Endpoint | Purpose | Protection |
|---|---|---|
| `/api/inngest` | Inngest invokes scheduled and event functions | Request signature verified with `INNGEST_SIGNING_KEY` |

There are no other public API routes. The former `/api/seed` route was removed.

## Rollback

Application: redeploy the previous Vercel deployment. Database: the migration is additive; old code ignores the new columns and tables, so rolling the app back does not require rolling the schema back.
