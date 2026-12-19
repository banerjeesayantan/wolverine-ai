# Verification checklist

Automated results (run in CI and locally with `npm test`, `npm run lint`):
unit tests for money, validation, ledger + audit, recurring jobs, analytics, FX, FX provider parsing, AI grounding, agents, and a static authorization guard.

Database-level behaviour (compare-and-set claim, atomic NUMERIC increments, rollback, one-time approval) was executed against PostgreSQL 16 by the author (`tests/integration/postgres-semantics.test.js`, 7 tests). The Prisma-level integration tests (`prisma-services.test.js`, 7 tests) were **not** executed by the author; check that the CI `integration` job is green.

The items below need a live environment (database, Clerk, Gemini, Resend, Inngest) and have **not** been executed by the author. Tick them off after `prisma migrate dev` and `npm run dev`.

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

## AI and agents
- [ ] With `GEMINI_API_KEY` set, "Generate AI briefing" stores a briefing; confirm the model name in `GEMINI_MODEL` is valid. Without the key, a template briefing is stored.
- [ ] Set a small budget, add expenses past it, run Budget Monitor: an alert appears and an approval request "Set your monthly budget to …" is waiting; the budget has **not** changed. Approve it: the budget changes once. Run the agent again: no duplicate alert or approval.
- [ ] Financial Reporter: approving sends one email to your own address.

## Interface
- [ ] Every nav item opens; mobile width (375px) scrolls the nav horizontally with no page-level horizontal scroll.
- [ ] Keyboard: Tab reaches nav links, buttons and form fields with a visible focus ring.
- [ ] Original screens (dashboard, account page, transaction form) still work.

## Security
- [ ] `/api/seed` returns 404. Unauthenticated requests to `/command-center`, `/agents`, `/risk`, `/fx` redirect to sign-in.
- [ ] `npm audit --omit=dev` and review `docs/dependency-audit.md`.
