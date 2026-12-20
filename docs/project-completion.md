# Wolverine AI — Completion Tracker

This is the source of truth for engineering completion. A feature is complete only when its implementation and the relevant tests pass. A green CI run does not prove live-provider or production-database readiness.

## Repository baseline

- Repository: [banerjeesayantan/wolverine-ai](https://github.com/banerjeesayantan/wolverine-ai)
- Default branch: `main`
- PR #4 (dependency and production-audit update): merged.
- PR #6 (platform reliability, migrations, provider abstraction and Inngest consolidation): merged.
- There are currently no open pull requests on the default branch.
- Current code-hardening work is isolated on `fix/wolverine-production-hardening`; it must pass CI and review before merge.
- Main uses Next.js 16.4.5, ESLint 10 and the checked-in Prisma migration history.
- Real credentials must never be committed to Git.

## Connected service inventory (checked 20 December 2026)

The connected accounts do not yet contain Wolverine-specific resources:

- Clerk: connected workspace has other development applications; no Wolverine AI application.
- Sentry: connected organization `agentbridge-qw` currently has an AgentBridge project; no Wolverine AI project.
- Vercel: no Wolverine AI deployment project is present in the connected account.
- Neon: connected projects include DeltaFlow and appforge; no Wolverine AI database.
- Do not reuse AgentBridge or DeltaFlow credentials, databases, deployments or Sentry project settings for Wolverine AI.

These services must be provisioned specifically for Wolverine AI before live integration verification.

## Implemented and merged platform work

- [x] Dependency update PR #4 merged.
- [x] Platform reliability PR #6 merged.
- [x] Prisma migration deployment is used in CI instead of `prisma db push`.
- [x] CI runs PostgreSQL 16 integration tests against checked-in migrations.
- [x] Gemini remains the default AI provider; optional Anthropic adapter is available.
- [x] Consequential agent actions require explicit, user-scoped approval.
- [x] Pending approval creation is protected against concurrent duplicates.
- [x] Monthly reporting and budget monitoring use the consolidated Inngest workflows.
- [x] No production credentials are stored in the repository.

## Current hardening branch — awaiting CI

- [ ] Align Clerk provider, header and route protection checks; provision local user rows with race-safe upsert on first sign-in.
- [ ] Make Arcjet initialization safe without development credentials and fail closed for protected writes in production when rate limiting is missing.
- [ ] Normalize cross-currency transaction analytics into the user's reporting currency using fresh stored reference rates. Unconvertible transactions must be excluded from aggregates and disclosed; ledger values must remain unchanged.
- [ ] Persist the budget's currency and convert the budget amount safely when the user changes reporting currency.
- [ ] Format account balances, transaction lists, charts and budgets using their actual currency.
- [ ] Fix receipt scanning so provider errors are never presented as successful scans.
- [ ] Await Next.js 16 route and search parameters; remove unnecessary client search-param dependencies.
- [ ] Enforce a single default account per user with a partial unique index and PostgreSQL integration coverage.
- [ ] Keep integration-health metrics scoped to the signed-in user.
- [ ] Require a verified sender for production email and avoid logging raw provider exceptions.
- [ ] Make production dependency-audit failures fail CI instead of being swallowed.
- [ ] Verify the branch's lint, unit tests, production build, PostgreSQL migrations/integration tests and dependency audit.

## Remaining financial correctness and security

- [ ] Verify every account, transaction, budget, receipt and insight operation enforces ownership.
- [ ] Verify all balance mutations are atomic and Decimal-safe under concurrent updates.
- [ ] Verify transaction create/update/delete audit history and recurring transaction idempotency.
- [ ] Verify currency conversion direction, rate freshness, missing-rate behaviour and reporting-currency changes.
- [ ] Verify date boundaries and reporting periods across UTC and the user's local timezone.
- [ ] Add two-user end-to-end tests for data isolation and forbidden resource access.
- [ ] Verify approval decisions are compare-and-set, expired/rejected approvals cannot execute, and approved side effects are idempotent.
- [ ] Verify every consequential tool remains allow-listed, schema-validated and approval-gated.
- [ ] Persist model/provider and token usage where returned without storing unnecessary personal prompts.

## Remaining product and operational verification

- [ ] Verify all navigation routes and empty, loading and error states.
- [ ] Verify dashboard, accounts, transactions, budgets, receipt scanning, Command Center, Intelligence, Agents, Risk, FX and Settings.
- [ ] Verify responsive layouts, keyboard navigation and accessibility.
- [ ] Verify user-visible errors never expose internal exceptions or provider payloads.
- [ ] Add end-to-end smoke tests for primary financial and agent workflows.
- [ ] Verify monthly reports and budget alerts use the same financial definitions as the dashboard.
- [ ] Verify Inngest schedules, retries, idempotency and operational observability in a live environment.
- [ ] Integrate and verify a dedicated Wolverine AI Sentry project.
- [ ] Provision a dedicated Wolverine AI Clerk application and test sign-up, sign-in, sessions and protected routes.
- [ ] Provision a dedicated PostgreSQL/Neon database and test an upgrade from the previous schema without losing existing data.
- [ ] Provision a dedicated Vercel project and configure only Wolverine-specific environment variables.
- [ ] Configure Gemini/Claude, Resend, Arcjet and Inngest using real credentials stored only in their provider dashboards.
- [ ] Run production migrations against a backed-up staging database; verify rollback and recovery procedures.
- [ ] Complete browser/mobile QA and production release checklist.

## Release rules

- A checkbox is checked only after the relevant implementation and verification are complete.
- CI green is necessary but not sufficient for live-service verification.
- Never run destructive database operations against production.
- Do not reuse credentials or resources belonging to another project.
- Do not merge or deploy without the repository owner's explicit approval.
