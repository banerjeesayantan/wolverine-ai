# Wolverine AI

Financial intelligence and controlled agent operations on top of a personal-finance ledger.

Wolverine AI started from the open-source [AI Finance Platform](https://github.com/piyush-eon/ai-finance-platform) by piyush-eon (accounts, transactions, budgets, receipt scanning). This repository keeps that foundation and adds a hardened ledger, deterministic analytics, grounded AI explanations, multi-currency analysis, approval-gated agents, and an audit trail. Check the original repository's license before redistributing.

> Status and verification are stated honestly in [docs/verification-checklist.md](docs/verification-checklist.md). Unit tests run in CI; flows that need a live database, Clerk, Gemini/Claude or Resend must be verified in your own environment with that checklist.

## What it does

| Area | What exists |
|---|---|
| Command Center | Net position, income/expenses, savings rate, cash-flow chart, category breakdown, budget status, alerts, forecast, AI briefing, recent activity. All figures are computed from your records. |
| Financial Operations | Accounts (with currency), transactions, budgets, receipt scanning, recurring transactions (the original app screens). |
| AI Intelligence | Anomaly detection, explainable forecast, saved AI briefings (Gemini by default; Claude can be selected with `AI_PROVIDER=anthropic`). |
| Cross-Border & FX | Per-account currency, stored ECB reference rates, portfolio valuation and exposure. Transaction analytics convert into the reporting currency using the latest fresh stored rate; transactions without a rate are excluded and disclosed. Ledger values never change. |
| Agent Operations | Financial Analyst, Budget Monitor, Financial Reporter. Tool allow-lists, schema-validated inputs, approval for consequential actions, step log, retries, token tracking. |
| Risk & Audit | Risk alerts, atomic transaction audit trail, integration configuration status. |

## Design principles

- **Calculation is separate from interpretation.** `services/analytics` and `services/fx` compute every number with Decimal arithmetic. The configured Gemini or Claude provider receives that evidence and may only explain it; output is schema-validated, must cite real evidence keys, and is rejected if it contains a figure that is not in the evidence (a deterministic narrative is used instead).
- **Least authority for agents.** An agent can call only its allow-listed tools. `update_budget` and `send_report_email` never run during an agent run: they create an approval request that is user-scoped, expires, and can be decided once.
- **Every query is scoped to the signed-in user.** Server actions start with `requireUser()` (enforced by a test that fails if one doesn't), and ownership of every referenced account/transaction is verified inside the database transaction.
- **Atomic money movement.** Balance changes are atomic increments in the same DB transaction as the ledger change and its audit record.

See [docs/architecture.md](docs/architecture.md) for the existing application architecture and [docs/corporate-finance-backend-contract.md](docs/corporate-finance-backend-contract.md) for the separate Corporate Finance API contract, implemented endpoint coverage, frontend mapping, and backend roadmap.

## Run locally (Windows, macOS, Linux)

Requirements: Node.js 20 or newer, a PostgreSQL database (a free Neon project works), and accounts for Clerk, Google AI Studio (Gemini) or Anthropic (Claude), Resend and Arcjet.

```
git clone https://github.com/banerjeesayantan/wolverine-ai
cd wolverine-ai
npm install --legacy-peer-deps
copy .env.example .env          # macOS/Linux: cp .env.example .env
```

Fill `.env` (see `.env.example`; every variable is explained there). Then:

```
npx prisma generate
npx prisma migrate deploy                       # applies the checked-in, reviewed migration history
npm run dev
```

In a second terminal, for scheduled jobs and the agent cron: `npx inngest-cli@latest dev`.

Scripts: `npm run dev`, `npm run build`, `npm run lint`, `npm test`.

## Tests

- `npm test`: unit suite, no database needed (money, validation, ledger, audit, recurring jobs, analytics, FX, AI grounding, agents, authorization guard).
- `npm run test:integration`: needs `DATABASE_URL` pointing at a **throwaway** PostgreSQL database.
  - `postgres-semantics.test.js` checks the SQL behaviour the services depend on (compare-and-set claims, atomic increments, rollback, one-time approvals) directly against Postgres.
  - `prisma-services.test.js` runs the real services through Prisma; it runs only when `PRISMA_INTEGRATION=1` (set in CI after `prisma generate` and `prisma migrate deploy`).
- `npm run lint` covers all source folders.
- CI (`.github/workflows/ci.yml`) runs lint, unit tests and `next build`, plus a second job with a Postgres 16 service that runs the integration tests.

## Deployment

See [docs/setup-and-deployment.md](docs/setup-and-deployment.md) (Vercel, Inngest sync, environment variables, migration procedure).

## Known limitations

- Unit tests use an in-memory stand-in for Prisma. The database behaviours they assume are separately verified against real PostgreSQL 16 by `postgres-semantics.test.js`; the Prisma-level integration tests are first exercised by the CI integration job.
- Charts on the original dashboard still do display arithmetic in JavaScript numbers; the new Command Center uses exact server-side values.
- Cross-currency transaction analytics use the latest stored reference rate, not the historical rate on the transaction date. Transactions without a fresh rate are excluded from aggregates and explicitly disclosed.
- The FX rate provider response format and the default Gemini model name still require live-service verification; both are isolated behind one small module each.
- No real banking, payments, trading or money transfer exists, by design.
