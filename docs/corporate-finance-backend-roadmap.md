# Wolverine Corporate Finance Backend Completion Roadmap

## Scope and rules
- Repository: `banerjeesayantan/wolverine-ai` (backend only). The separate `wolverine-corporate-finance` frontend is out of scope.
- `docs/corporate-finance-backend-contract.md` remains the API source of truth.
- Work one milestone at a time: inspect, implement in an isolated change, run focused tests, run full CI, review the diff, record evidence, then continue.
- Do not merge PRs, run destructive database operations, or alter migration history without explicit approval.
- Do not claim authenticated production readiness until real protected Clerk preview E2E tests pass.
- Preserve integer minor-unit money, strict organization tenancy, server-side role checks, transactional/idempotent writes, and auditability.

## 1. Finish report snapshot API hardening — IN PROGRESS
Current implementation is in open PR #20 (`feat/corporate-report-snapshot-api`). The last inspected PR head had passing CI, but route-level security tests need to be added before merge.

Pull/review:
- `app/api/v1/organizations/[[...path]]/route.js`
- `lib/corporate/report-snapshots.js`
- `lib/corporate/report-snapshot-service.js`
- `tests/corporate-report-snapshots.test.js`
- `tests/corporate-reports-route.test.js` (route-test convention)
- `docs/corporate-finance-backend-contract.md`

Add:
- `tests/corporate-report-snapshot-route.test.js`
- Cover no membership, role denial/allow-list, organization-scoped list/detail reads, cross-organization snapshot IDs returning NOT_FOUND, invalid report keys/cursors/page sizes, strict body validation (no client payload/totals), inclusive date range and exclusive UTC end boundary, bounded pagination and metadata-only list projection.
- Fix only defects demonstrated by tests; update contract if behavior changes.

Gate: focused tests + full lint/unit/build/Postgres integration CI pass; PR reviewed and remains unmerged pending approval.

## 2. Scheduled reports and bounded export jobs — IN PROGRESS (schedule foundation)
Inspect:
- `prisma/schema.prisma`, `prisma/migrations/`
- existing Inngest route/worker and scheduled notification/cleanup conventions
- `lib/corporate/report-snapshot-service.js`, `lib/corporate/reports.js`
- organization API route, `tests/`, `tests/integration/`

Implemented on stacked draft PR #21 (`feat/corporate-scheduled-reports`), based on PR #20. The branch adds organization-owned daily/weekly/monthly schedules, timezone/DST handling, durable report jobs, bounded claims with leases/fencing/retries, Inngest workers, immutable snapshot generation, and bounded CSV export jobs. CI passed on inspected head `aa97a181`; no Neon migration has been applied and authenticated preview E2E remains gated on protected credentials. PR #21 must be integrated after PR #20 and retargeted/rebased before merge.\n\nLikely additions (confirm conventions and schema before coding):
- migration and Prisma models for organization-owned schedules/export jobs, only if existing models are insufficient;
- `lib/corporate/report-schedules.js`;
- `lib/corporate/report-export-jobs.js`;
- scheduled worker under the existing Inngest function directory;
- route, unit, and PostgreSQL integration tests for tenant scope, bounded output, idempotent claims, leases, retries, and recovery.

Gate: no unbounded synchronous exports; deterministic UTC scheduling; concurrency-safe jobs; migration/integration CI passes.

## 3. Evidence-backed corporate financial insights — CI PASSED; INTEGRATION PENDING
Branch `feat/corporate-financial-insights` adds a deterministic insight engine and `GET /api/v1/organizations/:organizationId/reports/insights?from=YYYY-MM-DD&to=YYYY-MM-DD`. It compares approved expense-category totals with the immediately preceding equal-length period, requires at least two approved expenses in each comparable period, emits changes of at least 20%, and includes exact minor-unit amounts as decimal strings, counts, period boundaries, currency, and the calculation rule. New-category spend is surfaced only when there are at least two approved expenses and no prior approved spend. Reads are restricted to OWNER, ADMIN, and FINANCE_MANAGER and every aggregate is organization/currency scoped. No AI-generated causal claims, personal-finance data, FX conversion, or persistence are introduced.

CI passed on PR #22 head `f54ebf0d` (run 53094920723). Route-level role/tenant/date tests are included. Remaining: integrate the stacked PR chain in order, apply migrations where applicable, and execute protected authenticated preview E2E; no authenticated production readiness is claimed.

Gate: every numeric claim is reproducible from organization-scoped corporate data; no personal-finance data, invented figures, implicit FX conversion, or unsupported causal claims.

## 4. Approval-gated AI actions — IMPLEMENTATION PUSHED; VERIFICATION PENDING
Branch `feat/corporate-ai-action-approvals` adds a durable `CorporateAIActionProposal` model and migration, canonical payload hashing, and organization-scoped proposal/list/decision routes. The first supported action is a budget allocation adjustment. An active expense submitter may propose against a specific budget version; only OWNER, ADMIN, or FINANCE_MANAGER may approve/reject, and the proposer cannot decide their own proposal. Approval re-checks budget version and department tenancy, serializes budget lifecycle changes, validates allocation totals, then updates allocations, increments budget version, records an immutable `BudgetRevision`, and marks the proposal EXECUTED in one transaction. Expired and stale proposals are terminalized. No other action types are executable.

Remaining: verify Prisma generation/migration, focused route and helper tests, full CI, tenant boundary tests, and authenticated preview E2E. The migration has not been applied to Neon.

Gate: proposals are explicit, role-checked, versioned, idempotent, transactional, and audited; AI cannot authorize its own consequential action.

## 5. Receipt storage and lifecycle verification — BLOCKED EXTERNALLY
Inspect:
- `lib/corporate/receipt-storage.js`
- `lib/corporate/receipt-object-cleanup.js`
- receipt branches in the organization API route
- receipt lifecycle/cleanup tests and preview env documentation

Add/extend tests for R2 signing, private keys, integrity, size/time limits, provider failure, delete retries, leases, and exhausted retries. Verify replacement/retention semantics. Cloudflare R2 must be enabled by the account owner; configure scoped credentials only in dashboards, never in chat or source. Then test authenticated upload/download/delete/cleanup in preview.

Gate: private R2 bucket, configured preview secrets, authenticated lifecycle tests, no public URLs or secret leakage.

## 6. Authenticated E2E, security, and release verification — BLOCKED EXTERNALLY
Inspect `tests/e2e/`, `vitest.e2e.config.mjs`, `.github/workflows/ci.yml`, backend contract, and preview configuration.

Expand real Clerk-authenticated tests for organization access, roles, cross-org isolation, snapshots, jobs, insights, AI approvals, and receipts. Keep safe skip behavior when protected credentials are absent, but distinguish skipped E2E from passed authenticated E2E. Run migration, dependency/security, and preview smoke checks.

Gate: protected Clerk credentials configured outside chat; authenticated E2E actually executes; CI and preview are green; release claims match evidence.

## Status tracker
| Milestone | Status | Evidence / blocker |
|---|---|---|
| 1. Snapshot API hardening | In progress | PR #20 open; CI passed on inspected head; add route-level security tests. |
| 2. Scheduled reports/exports | Implementation pushed; CI passed on inspected head | Stacked draft PR #21; migrations not applied to Neon; authenticated preview tests still depend on protected credentials. |
| 3. Financial insights | CI passed; integration pending | Draft PR #22 stacked on PR #21; CI run 53094920723 passed, including route tests; protected authenticated E2E still not run. |
| 4. Approval-gated AI actions | Implementation pushed; verification pending | Branch `feat/corporate-ai-action-approvals`; draft PR creation and CI pending; migration not applied to Neon. |
| 5. Receipt storage | Blocked externally | Cloudflare R2 activation and preview credentials. |
| 6. Authenticated release | Blocked externally | Protected Clerk bearer and organization IDs in repository secrets. |

## Push protocol
Push only focused milestone files. Wait for one stable CI run before another push because superseded runs can be cancelled. Record commit SHA, changed files, focused test results, CI result, preview deployment state, and blockers before moving on.
