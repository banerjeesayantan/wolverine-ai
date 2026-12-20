# Wolverine AI — Completion Tracker

This document is the source of truth for remaining engineering work. It separates code that exists from behaviour that has been verified. Do not mark an item complete based only on the presence of a file or a successful unit-test run.

## Current repository baseline

- Default branch: `main`
- Dependency update PR: [#4](https://github.com/banerjeesayantan/wolverine-ai/pull/4) — open; do not merge until CI and review are clean.
- Backend security PR #5: merged.
- The repository's current `main` package manifest still uses Next.js 15 and the legacy `next lint` command. Local Next.js 16 work previously tested is not present on `main`.
- Local verification previously reported 163 unit tests passing and lint completing with 13 warnings. These results do not verify live integrations or production database migrations.
- The CI integration job currently builds a throwaway database with `prisma db push`; this does not validate deployable migration history.
- Live Clerk, Gemini, Resend, Arcjet and Inngest configuration is intentionally deferred until code-level work is complete. Never commit real credentials.

## Phase 1 — Repository and dependency stability

- [x] Reconcile PR #4 with the current `main` branch and locally tested dependency changes; validate the final dependency candidate on `fix/pr4-validation`.
- [x] Ensure `package.json` and `package-lock.json` are synchronized; clean `npm ci --legacy-peer-deps` passed.
- [x] Keep CI on `npm ci`; do not mask lockfile drift with `npm install`.
- [x] Run lint, unit tests, build and production dependency audit; the dependency candidate passed and production audit reported zero vulnerabilities.
- [x] Review and resolve dependency warnings that affect runtime or security; document accepted warnings. Remaining deprecation notices are documented and do not block runtime verification.

## Phase 2 — Database and persistence

- [x] Generate and review a complete additive migration for all current Prisma schema changes.
- [x] Verify migration history from an empty PostgreSQL database in GitHub Actions.
- [ ] Verify upgrade from the previous schema without deleting existing user data.
- [x] Change CI integration setup to apply migrations with `prisma migrate deploy`, not `db push`.
- [x] Add database-level coverage for agent approval deduplication and concurrent requests.
- [ ] Verify indexes, unique constraints, foreign-key behaviour and rollback expectations.

## Phase 3 — Financial correctness and authorization

- [ ] Verify account ownership checks for every account, transaction, budget, receipt and insight operation.
- [ ] Verify all balance mutations are atomic and decimal-safe.
- [ ] Verify transaction create/update/delete audit history and recurring transaction idempotency.
- [ ] Verify multi-currency valuation, stale/missing rates and currency conversion direction.
- [ ] Verify all dates and reporting periods use consistent timezone boundaries.
- [ ] Add end-to-end tests for two-user data isolation and forbidden resource access.

## Phase 4 — Agent reliability and safety

- [x] Make pending approval creation race-safe at the database level with a partial unique index.
- [ ] Verify approval decision is compare-and-set and an approved action executes at most once.
- [ ] Verify expired/rejected approvals cannot execute.
- [ ] Ensure agent execution status remains correct when approvals are reused across runs.
- [ ] Verify every consequential tool requires approval and every tool is allow-listed and schema-validated.
- [x] Add integration tests for duplicate concurrent agent runs and approval deduplication; existing tests cover approval expiry and action failure.
- [ ] Ensure sensitive tool inputs and provider errors are not written to user-visible logs.

## Phase 5 — AI provider architecture

- [x] Preserve the existing grounded Gemini insight flow and deterministic fallback.
- [x] Introduce a provider-neutral model interface.
- [x] Add an optional Anthropic Claude adapter with structured-output validation and request timeout. Provider failures use the existing deterministic fallback.
- [x] Keep provider choice server-side; never expose provider secrets to the browser.
- [x] Add provider selection through server configuration, with Gemini remaining the default until configured.
- [x] Test valid provider responses and unavailable/error cases using mocks; grounding tests cover malformed and fabricated narratives.
- [ ] Record provider/model and token usage where returned; do not log prompts containing unnecessary personal data.

## Phase 6 — Background jobs and notifications

- [x] Review legacy and Wolverine Inngest functions for duplicate budget/report behaviour.
- [x] Establish one authoritative budget-monitor workflow.
- [x] Existing PostgreSQL integration coverage verifies concurrent recurring claims are idempotent.
- [ ] Verify monthly reports and budget alerts use the same financial definitions as the dashboard.
- [ ] Verify job failures, retries, idempotency and operational observability in the live Inngest environment (requires live Inngest credentials).

## Phase 7 — UI and end-to-end quality

- [ ] Verify all navigation routes and empty/loading/error states.
- [ ] Verify dashboard, accounts, transactions, budgets, receipt scanning, Command Center, Intelligence, Agents, Risk and FX screens.
- [ ] Verify mobile layout and keyboard accessibility.
- [ ] Verify user-visible error messages do not expose internal exceptions.
- [ ] Add end-to-end smoke tests for the primary financial and agent workflows.

## Phase 8 — Release readiness

- [ ] Complete Clerk, PostgreSQL, Gemini/Claude, Resend, Arcjet and Inngest configuration using real secrets stored only in provider dashboards.
- [ ] Verify production migrations against a backed-up staging database before production.
- [x] Run full CI and integration suites after the final Inngest changes; GitHub Actions passed lint, unit tests, build, migration deployment and PostgreSQL integration tests on the completion branch.
- [ ] Verify production build and protected routes.
- [ ] Complete deployment checklist, rollback notes and environment-variable documentation.

## Completion rules

- A checkbox is checked only after the relevant implementation and verification are complete.
- CI green is necessary but not sufficient for live-service verification.
- Do not run destructive database operations against production.
- Do not merge pull requests, deploy, or add real API credentials without the repository owner's explicit approval.
