# Corporate Finance Backend Contract

This document is the source of truth for the separate `wolverine-corporate-finance` frontend integration. It describes what the API currently implements, what remains a release gate, and the domain boundaries required before the frontend can show live company data.

## Product boundary

The repository contains two bounded contexts:

- **Personal finance / AI operations** — the existing Wolverine AI application, its account and transaction ledger, analytics, FX, insights, and approval-gated agents. Existing same-origin pages and server actions remain supported.
- **Corporate finance API** — the versioned `/api/v1/organizations` API consumed by the separate Corporate Finance frontend. Corporate data must be organization-scoped and must not be inferred from a user's personal accounts or transactions.

The corporate API must never fabricate a value to fill a frontend card. Missing or unsupported resources return an explicit empty result or a documented capability error; they must not be silently mapped to personal-finance data.

## Authentication and tenant boundary

- Requests use a Clerk session JWT in `Authorization: Bearer <token>`.
- The API verifies the token server-side and resolves the internal Wolverine user.
- Every organization resource lookup is scoped by the organization ID and an authorization check before reading or writing data.
- Organization access is represented by active `OrganizationMember` records with explicit roles. Existing workspace owners are backfilled as `OWNER`; the owner remains the initial workspace creator. A user can belong to additional organizations through membership records. Invitation creation, email delivery, one-time acceptance, revocation, member listing, role changes, and suspension are implemented on this branch; authenticated Clerk end-to-end coverage remains a release gate.
- Do not expose organization IDs as proof of access. Every request must re-check authorization.
- The same-origin Clerk session fallback is retained for the original Wolverine app; the separate frontend must send a bearer token.

## API conventions

- Base path: `/api/v1/organizations`
- JSON response envelope: `{ "data": ... }`; errors use `{ "error": { "code": "...", "message": "..." } }`.
- Money is represented as integer minor units plus an ISO 4217 currency code. Never use floating-point amounts for writes.
- Dates are ISO-8601 timestamps. Persisted timestamps are returned in UTC.
- Mutating expense and approval requests require an `Idempotency-Key`.
- Expense and approval decisions require the current record version. A stale version returns `409 VERSION_CONFLICT`.
- Reusing an idempotency key with a different decision payload returns `409 IDEMPOTENCY_KEY_REUSED`.
- All writes are validated server-side and rate-limited.

## Organization membership API

All endpoints below require an authenticated Wolverine user. Organization-scoped endpoints require an active membership; the server derives the caller's role from the database and never trusts a role supplied by the client.

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/api/v1/organizations` | Discover active organization memberships; creates the user's legacy owner workspace only when needed | Authenticated |
| GET | `/api/v1/organizations/:organizationId/members` | List organization members and their status | Active member |
| GET | `/api/v1/organizations/:organizationId/invitations` | List invitation metadata (never returns token hashes) | Owner / Admin |
| POST | `/api/v1/organizations/:organizationId/invitations` | Invite an email address with a non-owner role; sends a seven-day, one-use invitation | Owner / Admin |
| POST | `/api/v1/organizations/invitations/accept` | Accept an invitation using a request-body token; signed-in email must match | Authenticated invitee |
| POST | `/api/v1/organizations/:organizationId/invitations/:invitationId/revoke` | Revoke a pending invitation | Owner / Admin |
| POST | `/api/v1/organizations/:organizationId/members/:memberId/role` | Change a member role; only the owner can grant Admin | Owner / Admin |
| POST | `/api/v1/organizations/:organizationId/members/:memberId/suspend` | Suspend member access; owner and self-suspension are blocked | Owner / Admin |

Invitation tokens are generated with cryptographically secure randomness, stored only as SHA-256 hashes, expire after seven days, are accepted transactionally once, and are bound to the invited email address. The invitation database enum deliberately excludes the OWNER role. If email delivery fails, the invitation is revoked rather than left usable.

## Implemented endpoints

| Method | Path | Purpose | Current limitations |
|---|---|---|---|
| GET | `/api/v1/organizations` | Discover all active organization memberships | Creates the legacy owner workspace only when the caller has no existing workspace bootstrap |
| GET | `/api/v1/organizations/{organizationId}/overview` | Budget/spend summary, department allocation, recent expenses | Based on corporate department budgets and approved expenses; current-year aggregate |
| GET | `/api/v1/organizations/{organizationId}/departments` | List departments | Basic records only |
| POST | `/api/v1/organizations/{organizationId}/departments` | Create or update a department allocation | Upsert by department name; no manager/team assignment |
| GET | `/api/v1/organizations/{organizationId}/expenses` | List expenses and status summary | Basic list/filter; no receipt storage or advanced cursor pagination |
| POST | `/api/v1/organizations/{organizationId}/expenses` | Submit an expense | One submitting user, department required, idempotent create |
| POST | `/api/v1/organizations/{organizationId}/expenses/{expenseId}/review` | Approve, reject, or request changes | Role-gated approver/finance roles; no configurable routing policy yet |
| GET | `/api/v1/organizations/{organizationId}/approvals` | List expense approval queue | Expense approvals only; no configurable approval policies |
| POST | `/api/v1/organizations/{organizationId}/approvals/{approvalId}/decision` | Decide an expense approval | Uses version check and append-only decision event |

## Frontend surface-to-domain map

| Frontend surface | Required backend domain | Current status |
|---|---|---|
| Overview | Organization, currency, budgets, departments, expenses, period aggregates | Partial: summary and department allocation endpoint exists |
| Budgets | Budget plans, periods, allocations, revisions, actuals | Not implemented as a complete domain |
| Expenses | Expense, receipt metadata/storage, employee, department, policy evaluation, audit | Partial: expense records and decisions exist; receipt workflow and policy engine do not |
| Approvals | Approval request, policy/routing, reviewer assignment, decision history | Partial: expense decision queue only |
| Notifications | Notification preferences, delivery state, read state, event source | Not implemented |
| AI Personal Assistant | Organization-scoped tools, evidence snapshots, agent runs, approvals | Existing personal-finance agent runtime is not yet exposed as a corporate tenant API |
| Reports & Analytics | Versioned report definitions, period snapshots, exports, currency-safe aggregates | Not implemented as a corporate API |
| Financial Insights | Evidence-backed insight records and provenance | Personal-finance insights exist; corporate organization-scoped insight API is not implemented |
| Departments | Department, cost center, manager, allocation, status | Partial: name and budget only |
| Team & Access | Organization members, invitations, roles, permission checks | Partial: membership persistence and role checks exist; invitation and member-management endpoints are implemented; authenticated end-to-end tests remain pending |
| Project Budgets | Projects, project allocations, commitments, actuals | Not implemented |
| Vendor Management | Vendors, payment terms, categories, risk/compliance metadata | Not implemented |
| Settings | Organization profile, fiscal calendar, currency, policies, integrations | Not implemented |

## Target domain model

The corporate bounded context should evolve around these organization-owned resources. Each resource must have an explicit organization foreign key and tenant-scoped indexes.

- **Organization** — legal/display name, base currency, fiscal year, timezone, lifecycle state.
- **OrganizationMember** — user, role, invitation/activation state, joined/disabled timestamps.
- **Department** — name, cost center, owner/manager, active state.
- **Budget** — period, currency, total allocation, version, status and approval metadata.
- **BudgetAllocation** — budget-to-department/project allocation with immutable revision history.
- **Project** — code, owner, department, dates, status.
- **ProjectBudget** — approved project allocation, committed spend, actual spend.
- **Expense** — employee, department, optional project/vendor, amount/currency, business purpose, receipt reference, status and version.
- **ExpenseDecisionEvent** — append-only actor, decision, reason, timestamp and idempotency key.
- **ApprovalPolicy / ApprovalStep** — policy conditions, ordered reviewers, thresholds and delegation.
- **Vendor** — legal/display identity, category, payment terms and status.
- **Notification** — recipient, source event, channel, delivery/read state.
- **AuditEvent** — append-only organization-scoped actor/action/resource record.
- **ReportSnapshot / FinancialInsight** — generated period, currency, evidence, calculation version and provenance.

Do not add speculative columns to the legacy personal-finance tables to represent corporate concepts. Keep corporate models in a clearly named schema section and corporate services under `services/corporate/`.

## Required implementation order

1. **Tenant foundation:** organization currency/fiscal calendar, membership persistence, role matrix and server-side role checks. Invitation lifecycle, member administration, and comprehensive cross-tenant integration tests remain release gates.
2. **Financial core:** budgets, allocations, departments, projects, expense lifecycle, receipt metadata and immutable audit events.
3. **Approvals:** configurable approval policies, reviewer routing, versioned decisions, delegation and idempotency.
4. **Operations:** vendors, notifications, organization settings and activity feed.
5. **Intelligence:** deterministic organization-scoped analytics, report snapshots, evidence-backed insights and approved agent tools.
6. **Frontend integration:** typed contract parity, Clerk token provider, loading/empty/error states, authenticated E2E coverage and preview deployment.

## Release gates

- Keep this API in preview until membership administration/invitations, comprehensive tenant-isolation tests, and authenticated Clerk end-to-end tests are complete.
- A schema migration must be additive, reviewed, tested against PostgreSQL, and accompanied by rollback/recovery notes.
- Verify that one tenant cannot read, mutate, enumerate, or infer another tenant's resources.
- Verify currency consistency, integer-minor-unit arithmetic, period boundaries, idempotent retries, optimistic concurrency, and audit immutability.
- Never report a page as live until its endpoint, persistence, authorization, and end-to-end journey are verified.
