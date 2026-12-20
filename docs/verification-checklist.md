# Verification checklist

Automated results (run in CI and locally with `npm test`, `npm run lint`):
unit tests for money, validation, ledger + audit, recurring jobs, analytics, FX conversion and normalization, FX provider parsing, AI grounding, agents, Arcjet fail-closed behaviour and a static authorization guard. PostgreSQL integration tests also verify the single-default-account constraint.

Database-level behaviour and Prisma-backed service tests are executed in GitHub Actions against PostgreSQL 16. The CI integration job applies the checked-in migration history with `prisma migrate deploy`, then runs `tests/integration/` including concurrent ledger, recurring-transaction, approval and user-isolation checks.

The items below need live external accounts and have **not** been verified in production. Tick them off only after configuring the relevant credentials, running `prisma migrate deploy` against a backed-up staging database, and testing the app with `npm run dev`.

## Ledger and isolation
- [ ] Create two users. User A creates an account and transactions; user B cannot see or open them (including via `/account/<A's id>`).
- [ ] Create, edit (amount, account, type) and delete transactions; the account balance matches a manual sum each time.
- [ ] Risk & Audit shows a CREATE, UPDATE and DELETE entry with correct before/after values.
- [ ] A recurring transaction dated today does not post a duplicate on the first scheduled run; trigger `process-recurring-transaction` twice for the same event and confirm one posting.

## Receipt scanning
- [ ] A JPEG/PNG/WebP receipt fills the form; a PDF or a renamed `.txt` is rejected with a clear message; a file over 5MB is rejected.
- [ ] The 11th scan within an hour is rate limited.

## Currency and FX
- [ ] Create an EUR account; FX page lists it; "Refresh reference rates" stores rates (confirm the Frankfurter response format; adjust `services/fx/provider.js` if it differs).
- [ ] Portfolio total equals balance × rate; rate date is shown; an account with no rate is listed as excluded.
- [ ] Transaction analytics convert native account amounts into the reporting currency using the latest fresh rate; missing-rate transactions are excluded and disclosed without changing ledger values.
- [ ] Changing reporting currency converts an existing budget amount using a fresh rate; the budget retains its denomination if the conversion cannot be completed.

## AI and agents
- [ ] With `AI_PROVIDER=gemini` and `GEMINI_API_KEY` set, "Generate AI briefing" stores a grounded briefing.
- [ ] With `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` set, Claude produces a grounded briefing; invalid, fabricated or unavailable model responses fall back to the deterministic narrative.
- [ ] Without a configured provider key, a deterministic briefing is stored.
- [ ] Set a small budget, add expenses past it, run Budget Monitor: an alert appears and an approval request "Set your monthly budget to …" is waiting; the budget has **not** changed. Approve it: the budget changes once. Run the agent again: no duplicate alert or approval.
- [ ] Financial Reporter: approving sends one email to your own address.
- [ ] Inngest monthly report cron creates approval requests only; no report email is sent until the user approves.
- [ ] Inngest daily budget monitor is the only budget-risk cron; verify duplicate runs do not duplicate alerts or approvals.

## Interface
- [ ] Every nav item opens; mobile width (375px) scrolls the nav horizontally with no page-level horizontal scroll.
- [ ] Keyboard: Tab reaches nav links, buttons and form fields with a visible focus ring.
- [ ] Original screens (dashboard, account page, transaction form) still work.

## Security
- [ ] `/api/seed` returns 404. Unauthenticated requests to `/command-center`, `/agents`, `/risk`, `/fx` redirect to sign-in.
- [ ] First sign-in creates one local user row even when the header and a protected page render concurrently.
- [ ] With production keys absent, protected financial mutations fail closed; with development keys absent, the app displays the setup state without crashing.
- [ ] Production email requires both `RESEND_API_KEY` and a verified `EMAIL_FROM`; provider errors are not exposed to users or raw logs.
- [ ] `npm audit --omit=dev` and review `docs/dependency-audit.md`.
