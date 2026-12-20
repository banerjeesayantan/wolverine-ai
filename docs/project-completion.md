# Wolverine AI — Completion Tracker

This is the source of truth for engineering completion. A feature is complete only when its implementation and relevant automated checks pass. A green CI run does not prove live-provider or production-database readiness.

## Repository baseline

- Repository: [banerjeesayantan/wolverine-ai](https://github.com/banerjeesayantan/wolverine-ai)
- Default branch: `main`
- PR #4 (dependency and production-audit update): merged.
- PR #6 (platform reliability, migrations, provider abstraction and Inngest consolidation): merged.
- PR #7 (financial correctness, auth/rate-limit hardening, currency-aware UI and production safeguards): merged on 20 December 2026.
- PR #7 merge commit: `c1261535f4c4656a4c6f53c1f979339acfca0160`.
- CI run [#168](https://github.com/banerjeesayantan/wolverine-ai/actions/runs/50636514847) passed lint, unit tests, production build, strict production dependency audit, PostgreSQL 16 migration deployment and integration tests.
- Main uses Next.js 16.4.5, ESLint 10 and the checked-in Prisma migration history.
- PR #8 (release-readiness and dedicated service setup): merged on 20 December 2026; merge commit `e465fa3c3ea627617d910c2d43a5b35595a9c0b0`.
- PR #10 (ledger concurrency, approval lifecycle, Sentry and Next.js runtime hardening): merged on 20 December 2026; merge commit `661dea524678e31b3328d54d08a4e1569b40f888`.
- PR #11 (agent approval retry/failure settlement): merged on 20 December 2026; merge commit `59b87cf6aef9757686ea05edbf269f4e31039062`.
- Main CI run [#260](https://github.com/banerjeesayantan/wolverine-ai/actions/runs/50642979232) passed quality and PostgreSQL integration jobs, including lint, unit tests, production build, production dependency audit and migration deployment.
- No real credentials are stored in Git.

## Dedicated service resources (created 20 December 2026)

All resources below are in the user's existing personal/main provider accounts, with separate Wolverine AI project identities. AgentBridge and DeltaFlow resources were not reused or modified.

- Clerk: dedicated `Wolverine AI` development application created. Application ID: `app_3Nk2JcNTfjFThX2mdy5rr6coNiu`. The development publishable key is configured in Vercel Preview/Development. The Clerk secret key is not available through the connected account API and still needs to be added directly in Vercel; do not paste it into Git or chat.
- Sentry: dedicated Next.js project `wolverine-ai` created in the existing `agentbridge-qw` organization; project ID `4512634412204032`. The repository `banerjeesayantan/wolverine-ai` is linked. `SENTRY_DSN` is stored as a sensitive Vercel Preview/Development variable; `NEXT_PUBLIC_SENTRY_DSN` is configured as a public DSN for browser telemetry.
- Neon: dedicated PostgreSQL 18 project `Wolverine AI` created in the existing personal Neon organization, region `aws-ap-southeast-1` (Singapore), project ID `cold-salad-69853996`. A separate `wolverine_ai` database and `wolverine_admin` role were provisioned. Database URLs are stored as sensitive Vercel environment variables for Preview/Development. The migrated `main` branch contains 11 successful migrations and 10 application tables. A clean `wolverine-preview-clean` branch was created from a pre-test snapshot and is now the Vercel Preview/Development database target; it has the 12 migrations (including the additive transaction-version migration from PR #10), 10 application tables and zero user/financial rows. No production or existing customer data was migrated.
- Vercel: dedicated project `wolverine-ai` created in the personal team and linked to `banerjeesayantan/wolverine-ai`; project ID `prj_nUY8npDy7DXVNMwnj2TcU7vth4wy`. The project uses Node.js 22 and `npm install --legacy-peer-deps`. Its build command runs Prisma migrations only for Preview deployments, then builds the app. Production builds skip migrations. The `commandForIgnoringBuildStep` setting skips pushes to `main` pending explicit release approval (Vercel Hobby does not support deployment policies). Preview deployment from the release-readiness branch is READY at `https://wolverine-ai-git-docs-wolveri-579ea5-banerjeesayantans-projects.vercel.app` (Vercel SSO protection enabled).
- Vercel Preview/Development environment variables configured: `DATABASE_URL`, `DIRECT_URL` (now targeting `wolverine-preview-clean`), `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `SENTRY_DSN`, Clerk sign-in/up URL settings, `AI_PROVIDER`, `GEMINI_MODEL`, and `EMAIL_FROM`. Vercel stores sensitive values as secrets and does not return them in plaintext. Production variables have not been configured.
- A Git push to `main` automatically attempted a Vercel Production build after PR #8 merged. It was canceled before deployment; no production release occurred. The Vercel ignore-build-step now holds `main` pushes until explicit release approval.
- Still missing: Clerk secret key, Gemini API key, Resend API key and verified sender, Arcjet key, Inngest event/signing keys, and optional `SENTRY_AUTH_TOKEN` for source-map uploads. Sentry SDK/instrumentation was merged in PR #10; a real preview error event and trace still need verification. No external-provider flow is marked verified until exercised end-to-end.

## Implemented in merged PR #10

- [x] Add an additive Prisma transaction-version migration for optimistic concurrency.
- [x] Prevent stale concurrent transaction edits from applying multiple balance deltas.
- [x] Abort overlapping bulk deletes when another request has already deleted a selected row.
- [x] Include the version token in recurring schedule claims.
- [x] Clamp month-end and leap-day recurrence dates; advance delayed schedules from their original anchor.
- [x] Enforce approval expiration in the database compare-and-set.
- [x] Replace the deprecated Next.js middleware entrypoint with the Next.js 16 proxy convention and make authenticated route groups dynamic.
- [x] Integrate `@sentry/nextjs` client/server/edge instrumentation with request, identity, header, cookie, and console-breadcrumb scrubbing. Session Replay is intentionally not enabled for this financial application.
- [x] Configure the Sentry public DSN for Preview/Development and keep the server DSN in a sensitive variable.
- [ ] Verify a controlled Sentry event and trace from the protected Preview deployment; source-map uploads also require `SENTRY_AUTH_TOKEN`.
- [ ] Complete browser, accessibility, and live-provider verification.
## Implemented and verified on main

- [x] Dependency update PR #4 merged; production dependency audit is a required CI check.
- [x] Platform reliability PR #6 merged.
- [x] CI applies checked-in Prisma migrations with `prisma migrate deploy`, not `prisma db push`.
- [x] PostgreSQL 16 integration tests run against the migration history.
- [x] Gemini is the default AI provider; an optional Anthropic adapter is available.
- [x] Consequential agent actions require explicit, user-scoped approval.
- [x] Pending approval creation is protected against concurrent duplicates.
- [x] Monthly reporting and budget monitoring use consolidated Inngest workflows.
- [x] First-sign-in Clerk user creation uses race-safe upsert and does not depend on header render ordering.
- [x] Clerk provider, header and sign-in/up routes require both publishable and secret keys.
- [x] Arcjet initialization is safe without a development key; protected financial mutations fail closed in production if rate limiting is missing.
- [x] Account, budget, alert, FX and transaction mutations are rate-limited.
- [x] Transaction analytics normalize account-currency values into the reporting currency using fresh stored reference rates. Missing-rate transactions are excluded and disclosed; ledger amounts are unchanged.
- [x] Budget currency is persisted and the budget amount is converted when reporting currency changes.
- [x] Account balances, transaction lists, charts and budget values use the correct currency.
- [x] A PostgreSQL partial unique index enforces one default account per user.
- [x] Receipt scan failures cannot be presented as successful scans.
- [x] Next.js route/search parameters are awaited; transaction edit state is passed from the server page.
- [x] Integration-health failure counts are scoped to the signed-in user.
- [x] Production email requires a configured sender; raw provider exceptions are not logged or returned.
- [x] The inherited Welth landing page, fabricated usage claims and testimonials were removed.
- [x] PR #7 merge commit passed CI run #168, including the strict production dependency audit and PostgreSQL integration tests.
- [x] PR #10 merged ledger concurrency, Next.js 16 proxy/runtime hardening, and privacy-scrubbed Sentry instrumentation.
- [x] PR #11 merged agent approval retry/failure lifecycle and atomic execution-step persistence fixes.
- [x] Main CI run #260 passed lint, unit tests, production build, production dependency audit, Prisma migration deployment and PostgreSQL integration tests.
- [x] Dedicated Wolverine AI Clerk, Sentry, Neon and Vercel resources provisioned without reusing AgentBridge/DeltaFlow resources.
- [x] Vercel Preview/Development configuration created for the dedicated database, Clerk development public key, Sentry DSN and non-secret app settings.
- [x] Vercel Preview build configured to apply Prisma migrations before the app build; Production builds skip migrations.
- [x] Vercel main-branch auto-deploy held with the ignore-build-step pending explicit release approval; the Hobby plan does not support deployment policies.

## Remaining financial correctness and security

- [x] Applied all 11 checked-in Prisma migrations to the dedicated Wolverine AI Neon Preview database. Verified 10 application tables, the critical partial unique indexes, and zero user/financial rows.
- [ ] Verify upgrade from the previous production schema without deleting existing user data.
- [ ] Verify all account, transaction, budget, receipt and insight operations enforce ownership, including two-user end-to-end tests.
- [ ] Verify all balance mutations are atomic and Decimal-safe under concurrent updates.
- [ ] Verify transaction create/update/delete audit history and recurring transaction idempotency with realistic concurrent workloads.
- [ ] Verify currency conversion direction, rate freshness, missing-rate behaviour and reporting-currency changes against live provider data.
- [ ] Verify date boundaries and reporting periods across UTC and user-local timezones.
- [ ] Verify approval decisions are compare-and-set, expired/rejected approvals cannot execute, and approved side effects are idempotent.
- [ ] Verify every consequential tool remains allow-listed, schema-validated and approval-gated.
- [ ] Persist model/provider and token usage where returned without storing unnecessary personal prompts.

## Remaining product and operational verification

- [ ] Verify all navigation routes and empty, loading and error states in a real browser.
- [ ] Verify dashboard, accounts, transactions, budgets, receipt scanning, Command Center, Intelligence, Agents, Risk, FX and Settings.
- [ ] Verify responsive layouts, keyboard navigation and accessibility.
- [ ] Verify user-visible errors never expose internal exceptions or provider payloads.
- [ ] Add end-to-end smoke tests for primary financial and agent workflows.
- [ ] Verify monthly reports and budget alerts use the same financial definitions as the dashboard.
- [ ] Verify Inngest schedules, retries, idempotency and operational observability in a live environment.
- [ ] Add the dedicated Clerk secret key to Vercel Preview/Development and verify sign-up, sign-in, sessions and protected routes.
- [x] Vercel Preview deployment applied all 11 Prisma migrations and completed a successful Next.js production build.
- [ ] Re-run the Prisma/PostgreSQL integration suite on the clean Neon Preview branch with a suitably sized compute. The first live Preview attempt stalled under concurrent database tests and was canceled; do not count it as a pass. GitHub CI run #178 passed the same integration suite against ephemeral PostgreSQL 16.
- [ ] Complete browser smoke tests against the Preview deployment.
- [x] Integrate the Sentry SDK/instrumentation with privacy scrubbing; [ ] verify a controlled test error and traces from the preview app.
- [ ] Verify the Vercel Production Branch is `main` before any release.
- [ ] Configure Gemini/Claude, Resend, Arcjet and Inngest using real credentials stored only in provider dashboards.
- [ ] Run production migrations against a backed-up staging database; verify rollback and recovery procedures.
- [ ] Complete browser/mobile QA and the production release checklist.
- [ ] Configure production environment variables and deploy only after explicit release approval.

## Release rules

- A checkbox is checked only after the relevant implementation and verification are complete.
- CI green is necessary but not sufficient for live-service verification.
- Never run destructive database operations against production.
- Never reuse credentials or resources belonging to another project.
- Do not deploy to production without the repository owner's explicit approval.
