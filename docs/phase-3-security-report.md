# Phase 3 — Backend & security repair

Each item below was traced in the original source and now has a fix. "Test" names the automated check in `tests/unit/`.

| # | Defect (original behaviour) | Fix | Test |
|---|---|---|---|
| 1 | `getUserTransactions(query)` spread caller input after `userId`, allowing user scoping to be overridden | Strict whitelisted filters; `userId` pinned by `buildTransactionWhere` | validation: "user scoping" |
| 2 | `updateTransaction` never verified the destination account's owner | Ownership checked inside the DB transaction (`ledger.js`) | ledger: "cannot move onto another user's account" |
| 2b | Moving a transaction between accounts only adjusted the new account | Reverse on old, apply on new, atomically | ledger: "account changes" |
| 3 | Public `GET /api/seed` wiped and recreated data using placeholder IDs | Route and `actions/seed.js` removed | n/a (deleted) |
| 4 | `scanReceipt` unauthenticated, unlimited, trusted `file.type`, `JSON.parse` + `parseFloat` | Auth, 10/hour limit, 5MB cap, magic-byte type check, schema-validated output | receipt tests |
| 5 | `sendEmail` was an exported server action (arbitrary recipients) | Moved to `lib/email/send-email.js`, not a server action; only called by Inngest with DB-sourced addresses | n/a |
| 6 | Float arithmetic on money; read-modify-write balances | `decimal.js` helpers; balances change only via atomic `increment` | money + ledger tests |
| 7 | Recurring job could double-post on retry/duplicate events | Compare-and-set claim + post in one DB transaction | recurring: "retries do not double-post", rollback test |
| 7b | New recurring transactions were treated as due immediately (duplicate on first cron) | Due only when `nextRecurringDate <= now` | recurring: "never-processed is NOT due" |
| 8 | `updateDefaultAccount` called an undefined function after the write | Rewritten; ownership verified before clearing the old default, in one transaction | (needs DB integration test) |
| 9 | `bulkDeleteTransactions` used `-Decimal` (invalid) and wrong sign handling | Decimal-safe reversal in `deleteTransactionsForUser` | ledger: "restores balances with correct sign" |
| 10 | Mass assignment via `...data` on create/update | zod schemas strip unknown keys | validation: "strips fields" |
| 11 | Month-end filters used midnight of the last day, excluding that day | Exclusive upper bound (start of next month) in budget + monthly report | (needs DB integration test) |
| 12 | Raw `error.message` returned to clients | `toSafeError`: known errors pass through, others logged and masked | — |
| 13 | Arcjet: 10 writes/hour for everything; bot rule blocked monitors | 120/hour writes, 10/hour AI, monitors allowed | — |

## Review follow-ups (branch `feat/phase-3-backend-security`, after `d58f18c`)
- `.env.example` was silently excluded by `.gitignore` (`.env*`); fixed.
- Editing a recurring transaction recomputed its schedule from the original date (could trigger an extra posting); schedule is now preserved unless date/interval change. 4 tests.
- Next.js hides messages of errors *thrown* from server actions in production; create/update transaction, create account and receipt scan now return `{ success:false, error }` and `useFetch` toasts it.
- `npm run lint` skipped `actions/` and `services/`; script now covers all source folders. CI also runs `next build`.
- Added guard tests: every server action must call `requireUser()` first; no `"use server"` outside `actions/`; removed endpoints stay removed (verified by mutation).
- Dependency audit: see `docs/dependency-audit.md` (55 → 23; production 31 → 5).

## Not yet verified (honest status)
- `next build` and Prisma-backed integration tests were **not run** in the authoring sandbox (Prisma engine download blocked). CI (`.github/workflows/ci.yml`) runs lint + unit tests; add a Postgres service for integration tests in Phase 9.
- Unit tests use an in-memory fake DB that mimics the Prisma calls used. It proves logic and rollback behaviour, not Postgres isolation. The recurring claim relies on `updateMany` being atomic under READ COMMITTED, which is standard Postgres behaviour but should be exercised against a real database.
- `GEMINI_MODEL` default is configurable; confirm the model name against current Gemini docs.
- Not changed yet: React 19 RC and Arcjet alpha dependencies (Phase 2), route protection for future pages.

## Running
```
npm install --legacy-peer-deps
npm test
npm run lint
```
