# Setup and deployment

## Environment variables

See `.env.example`. `AI_PROVIDER` defaults to `gemini`; set it to `anthropic` to use Claude. The selected provider key must be configured. Server-only secrets (`CLERK_SECRET_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `ARCJET_KEY`, `DATABASE_URL`, Inngest keys) must never be prefixed `NEXT_PUBLIC_`. Only `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and the Clerk URL settings are public.

## Database migration (do this deliberately)

1. On a **development** database: `npx prisma migrate dev --name wolverine_phase2`. This generates `prisma/migrations/<timestamp>_wolverine_phase2/migration.sql`. Read it. It should only add columns with defaults, add nullable columns, add one index, and create new tables and enums.
2. Commit the generated migration.
3. For production: `npx prisma migrate deploy` run by you against the production database after taking a backup. The build does not run migrations.

Existing rows keep working: new account columns default (`currency = 'USD'`, `baseCurrency = 'USD'`) and transaction FX fields are nullable.

## Vercel

1. Import the repository; framework preset Next.js; install command `npm install --legacy-peer-deps`.
2. Add every variable from `.env.example` for Production (and Preview if used).
3. Clerk: add your production domain in the Clerk dashboard and set the sign-in/up URLs. This app uses no Clerk webhooks (the user row is created on first sign-in).
4. Inngest: create an app, set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY`, then sync the app URL `https://<your-domain>/api/inngest`. This registers the cron jobs (recurring transactions, monthly reports, budget alerts, FX refresh, daily budget monitor).
5. Arcjet: set `ARCJET_KEY`. Confirm monitoring requests (Inngest) are not blocked by the bot rule.
6. Resend: verify a sending domain and set `EMAIL_FROM` to an address on it.

## Webhooks and endpoints

| Endpoint | Purpose | Protection |
|---|---|---|
| `/api/inngest` | Inngest invokes scheduled and event functions | Request signature verified with `INNGEST_SIGNING_KEY` |

There are no other public API routes. The former `/api/seed` route was removed.

## Rollback

Application: redeploy the previous Vercel deployment. Database: the migration is additive; old code ignores the new columns and tables, so rolling the app back does not require rolling the schema back.
