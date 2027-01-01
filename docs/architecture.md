# Architecture

```mermaid
flowchart LR
  UI[Next.js pages and client components] --> ACT[Server actions<br/>requireUser + rate limit + zod]
  ACT --> SVC[Services]
  subgraph SVC[Domain services - pure and injectable]
    LED[transactions/ledger<br/>atomic writes + audit]
    REC[transactions/recurring<br/>compare-and-set]
    ANA[analytics/engine<br/>Decimal maths]
    FX[fx/convert + analytics + provider]
    AI[ai/insights<br/>grounding checks]
    AG[agents/runtime + tools + agents]
  end
  SVC --> DB[(PostgreSQL via Prisma)]
  AI --> GEM[Gemini]
  AG --> GEM
  AG --> MAIL[Resend]
  FX --> ECB[Frankfurter / ECB rates]
  JOBS[Inngest cron jobs] --> REC
  JOBS --> AG
  JOBS --> FX
```

## Layers and where they live

| Layer | Location | Notes |
|---|---|---|
| Presentation | `app/`, `components/` | Server components fetch via actions; small client components for buttons. |
| Application | `actions/` | Authenticate, rate limit, validate, call a service, return `{success, ...}`. |
| Domain | `services/` | Takes its database as a parameter, so it is unit-tested with in-memory fakes. |
| Infrastructure | `lib/`, `services/agents/prisma-*.js` | Prisma, Clerk, Arcjet, Resend, Gemini and Claude adapters. |
| Jobs | `lib/inngest/` | Recurring transactions, approval-gated monthly reports, one budget-monitor agent, FX refresh. |

## Key flows

**Create / edit / delete a transaction** (`services/transactions/ledger.js`): one DB transaction verifies account ownership, writes the ledger row, applies an atomic balance increment, and writes the audit record. Any failure rolls all of it back.

**Recurring posting** (`services/transactions/recurring.js`): claims the schedule with `updateMany` keyed on the `nextRecurringDate` that was read. Of two concurrent runs only one claim succeeds; claim, posting, balance and audit commit together.

**Cross-currency analytics** (`services/fx/analytics.js`): transaction amounts are normalized into the user's reporting currency with a fresh stored reference rate. Missing-rate rows are excluded from aggregates and surfaced to the UI; the underlying ledger amount is never modified. Budget amounts store their currency and are converted transactionally when reporting currency changes.\n\n**AI briefing** (`services/ai/insights.js`): engine output becomes an evidence object; the selected Gemini or Claude provider returns JSON; the response is schema-checked, every `evidenceKey` must exist, and every number in the text must appear in the evidence. Failure falls back to a template built only from evidence.

**Agent run with approval** (`services/agents/runtime.js`): the agent calls tools by name; a tool outside its allow-list is denied and recorded; consequential tools create one open approval per (user, action, payload), enforced by a PostgreSQL partial unique index; `decideApproval` is user-scoped, checks expiry, claims the approval with compare-and-set, re-validates the stored payload, then executes.

## Data model additions (additive only)

`Account.currency`, `User.baseCurrency`, `Budget.currency`, FX record fields on `Transaction`, and new tables `ExchangeRate`, `TransactionAudit`, `FinancialInsight`, `RiskAlert`, `AgentExecution`, `AgentApproval`. Audit rows intentionally have no foreign key to `Transaction`, so history survives deletion.


## Separate Corporate Finance API boundary

The corporate frontend is a separate product surface and must not read the personal-finance UI's server actions directly. Its requests enter through `app/api/v1/organizations/`, authenticate a Clerk bearer token with `lib/auth/require-api-user.js`, enforce tenant access, validate input, and call corporate domain services. Corporate records belong to an organization; they must not be inferred from the signed-in user's personal accounts or transactions.

The corporate API now includes organization membership and invitations, role-based access, departments, expenses and single-reviewer approvals, corporate and project budgets, expense policies and receipts, vendor management, notifications, organization settings, a secret-free integration request registry, and read-only corporate reporting. Its detailed endpoint contract, implemented limitations, release gates, and frontend mapping live in [corporate-finance-backend-contract.md](corporate-finance-backend-contract.md).

Keep the two bounded contexts separate:
- Existing personal-finance services remain under their current `services/` and `actions/` paths.
- New corporate capabilities should be implemented under `services/corporate/` with organization-scoped repositories and authorization checks.
- Corporate Prisma models should remain explicitly grouped in the corporate section of `prisma/schema.prisma`.
- Every corporate query must include an organization scope derived from an authorized membership, never from a client-supplied organization ID alone.
