# Setup and deployment

## Environment variables

See `.env.example`. `AI_PROVIDER` defaults to `gemini`; set it to `anthropic` to use Claude. The selected provider key must be configured. Server-only secrets (`CLERK_SECRET_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `ARCJET_KEY`, `DATABASE_URL`, Inngest keys) must never be prefixed `NEXT_PUBLIC_`. Only `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and the Clerk URL settings are public.

## Dedicated Wolverine AI resources

The personal provider accounts now contain separate Wolverine AI resources:

- Clerk development application: `Wolverine AI`.
- Sentry Next.js project: `wolverine-ai`.
- Neon PostgreSQL 18 project: `Wolverine AI`, Singapore region.
- Vercel project: `wolverine-ai`, linked to `banerjeesayantan/wolverine-ai`.

Vercel Preview and Development have the dedicated Neon database URLs, Clerk development publishable key and URL settings, Sentry DSN, AI provider/model defaults and email sender placeholder. Sensitive values are stored as Vercel secrets and are not returned in plaintext by the provider API. Production environment variables are not configured. Add the Clerk secret key directly in Vercel; do not put it in Git or chat. The remaining provider keys (Gemini, Resend, Arcjet and Inngest) are intentionally not configured until supplied.

## Database migration (do this deliberately)

The repository includes a reviewed additive migration that brings the original finance schema up to the current Wolverine AI schema, including FX, audit, risk, agent execution and approval tables.

1. Use the dedicated Wolverine AI Neon database only for development/staging verification. Do not point this step at another application's database.
2. Confirm `DATABASE_URL` and `DIRECT_URL` point to the dedicated Wolverine AI database.
3. Run `npx prisma generate`.
4. Run `npx prisma migrate deploy` to apply the checked-in migration history. Do not use `prisma db push` as a substitute for migration history.
5. Run the PostgreSQL integration tests and browser smoke checks against this isolated database.
6. For future schema changes, use `npx prisma migrate dev --name <descriptive_name>` against a development database, inspect the generated SQL, and commit the migration with the matching schema change.
7. For production, take a database backup first, then run `npx prisma migrate deploy` as a controlled release step. The application build does not run migrations.

The Wolverine AI migrations are additive: existing account currency values are initialized to USD, the user's reporting currency defaults to USD, transaction FX fields are nullable, budget currency is recorded explicitly, and the new feature tables are created without deleting financial records. Existing budgets are assigned the user's current reporting currency. A partial unique index preserves the single-default-account invariant; if legacy data contains multiple defaults, the oldest default is retained. Confirm the user's intended currency before relying on the USD default for pre-existing accounts.

## Vercel

The personal Vercel project `wolverine-ai` is already linked to the GitHub repository. Project creation was link-only; no deployment was created.

1. Keep Preview/Development isolated while integration work is in progress. The project uses Node.js 22 and `npm install --legacy-peer-deps`, matching the repository's CI install flags. Preview and Development currently use a clean, separate Neon branch named `wolverine-preview-clean`.
2. The Vercel build command runs `npx prisma migrate deploy` only when `VERCEL_ENV=preview`, then runs `npm run build`. Production builds skip migrations. The real Prisma/PostgreSQL integration suite is verified in GitHub CI against an ephemeral PostgreSQL 16 service (run #178). A separate attempt against the Neon Preview compute stalled under concurrent tests and was canceled; it remains unverified against Neon.
3. Add `CLERK_SECRET_KEY` directly to Vercel Preview/Development. The public Clerk publishable key and URL settings are already present there.
4. Configure `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY` if selected), `RESEND_API_KEY`, `ARCJET_KEY`, `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` when those provider accounts are ready.
5. Clerk: add the preview hostname to the Clerk development instance's allowed domains and test sign-in/up. This app uses no Clerk webhooks; the local user row is race-safely upserted on first authenticated request.
6. Inngest: create an app, set its keys, then sync the app URL `https://<your-preview-domain>/api/inngest`. This registers recurring transaction processing, monthly report approval requests, daily budget monitoring, and weekday FX refresh. Monthly report emails and consequential budget changes remain approval-gated.
7. Arcjet: set `ARCJET_KEY`. Protected financial mutations fail closed with HTTP 503 in production if Arcjet is missing. Confirm monitoring requests (Inngest) are not blocked by the bot rule.
8. Resend: verify a sending domain and set `EMAIL_FROM` to an address on it. Production email is disabled unless both `RESEND_API_KEY` and `EMAIL_FROM` are configured.
9. Configure Production variables and deploy only after staging verification and explicit release approval. Vercel's ignore-build-step currently skips pushes to `main`; remove or change it only when the owner explicitly approves a release. The connected Hobby plan cannot use deployment policies to block production deployments.

## Webhooks and endpoints

| Endpoint | Purpose | Protection |
|---|---|---|
| `/api/inngest` | Inngest invokes scheduled and event functions | Request signature verified with `INNGEST_SIGNING_KEY` |

There are no other public API routes. The former `/api/seed` route was removed.

## Rollback

Application: redeploy the previous Vercel deployment. Database: the migration is additive; old code ignores the new columns and tables, so rolling the app back does not require rolling the schema back.
