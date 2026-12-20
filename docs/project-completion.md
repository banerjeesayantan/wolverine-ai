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
- No real credentials are stored in Git.

## Connected service inventory (checked 20 December 2026)

The connected accounts do not yet contain Wolverine-specific resources:

- Clerk: connected workspace has other development applications; no Wolverine AI application.
- Sentry: connected organization `agentbridge-qw` has an AgentBridge project; no Wolverine AI project.
- Vercel: no Wolverine AI deployment project is present in the connected account.
- Neon: connected projects include DeltaFlow and appforge; no Wolverine AI database.
- Do not reuse AgentBridge or DeltaFlow credentials, databases, deployments or Sentry project settings for Wolverine AI.

Dedicated resources and real credentials are still required before live integration verification.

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

## Remaining financial correctness and security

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
- [ ] Create and integrate a dedicated Wolverine AI Sentry project.
- [ ] Create a dedicated Wolverine AI Clerk application and test sign-up, sign-in, sessions and protected routes.
- [ ] Provision a dedicated PostgreSQL/Neon database and test a data-preserving upgrade from the previous schema.
- [ ] Provision a dedicated Vercel project and configure only Wolverine-specific environment variables.
- [ ] Configure Gemini/Claude, Resend, Arcjet and Inngest using real credentials stored only in provider dashboards.
- [ ] Run production migrations against a backed-up staging database; verify rollback and recovery procedures.
- [ ] Complete browser/mobile QA and the production release checklist.

## Release rules

- A checkbox is checked only after the relevant implementation and verification are complete.
- CI green is necessary but not sufficient for live-service verification.
- Never run destructive database operations against production.
- Never reuse credentials or resources belonging to another project.
- Do not deploy to production without the repository owner's explicit approval.
