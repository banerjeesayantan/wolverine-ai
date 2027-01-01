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
- Every organization resource lookup is scoped by the organization ID and an authorization check before reading or writing data. PostgreSQL triggers additionally reject cross-organization expense/department references, inactive or cross-tenant expense submitters/decision actors, budget creators/revision actors outside the tenant, and budget allocations pointing at another organization's department.
- Organization access is represented by active `OrganizationMember` records with explicit roles. Existing workspace owners are backfilled as `OWNER`; the owner remains the initial workspace creator. A user can belong to additional organizations through membership records. Invitation creation, email delivery, one-time acceptance, revocation, member listing, role changes, and suspension are implemented on this branch; authenticated Clerk end-to-end coverage remains a release gate.
- Do not expose organization IDs as proof of access. Every request must re-check authorization.
- The same-origin Clerk session fallback is retained for the original Wolverine app; the separate frontend must send a bearer token.



Member and invitation list endpoints accept `limit` (default 50, maximum 100) and an opaque base64url `cursor`. Both use descending `(createdAt, id)` keyset ordering, fetch at most `limit + 1` rows, and return `page: { limit, hasMore, nextCursor }`. Invalid page sizes and malformed cursors return `400` before the list query. Every page remains scoped to the authorized organization; invitation reads additionally require OWNER or ADMIN.\n\nMembership and invitation lifecycle mutations write append-only `CorporateMembershipEvent` records in the same database transaction as the underlying change. The feed includes invitation creation/acceptance/revocation, role changes, and member suspension under the `membership` resource filter. Event snapshots contain role/status metadata only: invitation tokens, token hashes, and invitee email addresses are never copied into the audit record. Repeated no-op role assignments and suspensions do not create duplicate lifecycle events. Delivery failures that revoke a newly created invitation are recorded as a revocation event with a non-sensitive cause code.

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
| GET | `/api/v1/organizations/:organizationId/members` | List organization members and their status with stable cursor pagination | Active member |
| GET | `/api/v1/organizations/:organizationId/invitations` | List invitation metadata with stable cursor pagination (never returns token hashes) | Owner / Admin |
| POST | `/api/v1/organizations/:organizationId/invitations` | Invite an email address with a non-owner role; sends a seven-day, one-use invitation | Owner / Admin |
| POST | `/api/v1/organizations/invitations/accept` | Accept an invitation using a request-body token; signed-in email must match | Authenticated invitee |
| POST | `/api/v1/organizations/:organizationId/invitations/:invitationId/revoke` | Revoke a pending invitation | Owner / Admin |
| POST | `/api/v1/organizations/:organizationId/members/:memberId/role` | Change a member role; only the owner can grant Admin | Owner / Admin |
| POST | `/api/v1/organizations/:organizationId/members/:memberId/suspend` | Suspend member access; owner and self-suspension are blocked | Owner / Admin |\n| POST | `/api/v1/organizations/:organizationId/members/:memberId/reactivate` | Restore a suspended member to active access | Owner / Admin |
| POST | `/api/v1/organizations/:organizationId/members/:memberId/remove` | Remove organization access while retaining the membership row and financial/audit references | Owner / Admin; owner removal requires ownership transfer; active approvals/projects must be reassigned; reason required |
| POST | `/api/v1/organizations/:organizationId/members/:memberId/transfer-ownership` | Transfer organization ownership to an active member; demote the previous owner to Admin atomically | Current Owner only; reason required |



Member role changes and status transitions use conditional database updates inside the same transaction as their immutable lifecycle event. If a concurrent update wins, the request returns `409 MEMBER_CHANGED_CONCURRENTLY` instead of recording an audit snapshot based on stale state. Reactivation accepts only a currently suspended, non-owner member and records `MEMBER_REACTIVATED` transactionally. Repeated suspension is idempotent; attempting to reactivate an already-active member returns `409 MEMBER_NOT_SUSPENDED`.\n\nInvitation tokens are generated with cryptographically secure randomness, stored only as SHA-256 hashes, expire after seven days, are accepted transactionally once, and are bound to the invited email address. The invitation database enum deliberately excludes the OWNER role. If email delivery fails, the invitation is revoked rather than left usable.

## Implemented endpoints

| Method | Path | Purpose | Current limitations |
|---|---|---|---|
| GET | `/api/v1/organizations` | Discover all active organization memberships | Creates the legacy owner workspace only when the caller has no existing workspace bootstrap |
| GET | `/api/v1/organizations/{organizationId}/overview` | Budget/spend summary, department allocation, recent expenses | Based on corporate department budgets and approved expenses; current-year aggregate |
| GET | `/api/v1/organizations/{organizationId}/settings` | Read organization profile, currency, timezone, fiscal calendar, and version | Active member |
| POST | `/api/v1/organizations/{organizationId}/settings` | Update organization settings with audit history | Owner / Admin; expectedVersion, reason, Idempotency-Key |
| GET | `/api/v1/organizations/{organizationId}/settings/history` | Read immutable settings change history | Active member |
| GET | `/api/v1/organizations/{organizationId}/departments` | List departments | Basic records only; bounded to 100 records |
| POST | `/api/v1/organizations/{organizationId}/departments` | Create or update a department allocation | Upsert by department name; no manager/team assignment |
| GET | `/api/v1/organizations/{organizationId}/projects` | List organization projects with department, owner, and budget summaries | Active organization member; bounded to 100 records |
| POST | `/api/v1/organizations/{organizationId}/projects` | Create a project with department and active member owner | Finance administrator; unique organization project code; Idempotency-Key required |
| GET | `/api/v1/organizations/{organizationId}/projects/{projectId}` | Read project details and fiscal-year budgets | Active organization member |
| POST | `/api/v1/organizations/{organizationId}/projects/{projectId}/status` | Change project lifecycle status with expectedVersion | Finance administrator; versioned lifecycle transitions |
| GET | `/api/v1/organizations/{organizationId}/vendors` | List vendors with optional status/category filters | Active organization member; bounded to 100 records |
| POST | `/api/v1/organizations/{organizationId}/vendors` | Create an organization vendor with payment terms and risk classification | Finance administrator; Idempotency-Key required |
| GET | `/api/v1/organizations/{organizationId}/vendors/{vendorId}` | Read vendor profile, expense count, and immutable audit history | Active organization member |
| POST | `/api/v1/organizations/{organizationId}/vendors/{vendorId}/update` | Replace vendor profile fields with optimistic concurrency | Finance administrator; expectedVersion, reason, and Idempotency-Key required |
| POST | `/api/v1/organizations/{organizationId}/vendors/{vendorId}/status` | Change vendor lifecycle status | Finance administrator; expectedVersion, reason, and Idempotency-Key required |
| GET | `/api/v1/organizations/{organizationId}/project-budgets` | List project budgets and calculated actual/committed spend | Active organization member; optional `projectId` filter |
| POST | `/api/v1/organizations/{organizationId}/project-budgets?projectId={projectId}` | Create one project budget per fiscal year | Finance administrator; Idempotency-Key required |
| GET | `/api/v1/organizations/{organizationId}/project-budgets/{budgetId}` | Read project budget performance and immutable revision history | Active organization member |
| POST | `/api/v1/organizations/{organizationId}/project-budgets/{budgetId}/revise` | Revise a draft project budget with optimistic concurrency | Finance administrator; Idempotency-Key required |
| POST | `/api/v1/organizations/{organizationId}/project-budgets/{budgetId}/activate` | Activate a project budget after overlap validation | Finance administrator; Idempotency-Key required |
| POST | `/api/v1/organizations/{organizationId}/project-budgets/{budgetId}/close` | Close an active project budget | Finance administrator; Idempotency-Key required |
| GET | `/api/v1/organizations/{organizationId}/expenses` | List expenses and status summary | Basic list/filter; includes receipt metadata when attached; no advanced cursor pagination |
| POST | `/api/v1/organizations/{organizationId}/expenses` | Submit an expense | One submitting user, department required, idempotent create |
| POST | `/api/v1/organizations/{organizationId}/expenses/{expenseId}/receipt` | Attach one validated receipt image to an expense (multipart field `file`) | Submitter or finance/approval role; JPEG, PNG, WebP; max 5 MB; one receipt per expense |
| POST | `/api/v1/organizations/{organizationId}/expenses/{expenseId}/receipt-delete` | Remove the attached receipt and retain immutable metadata history | Submitter or finance/approval role; conditional delete; R2 cleanup may require operational reconciliation |
| GET | `/api/v1/organizations/{organizationId}/expenses/{expenseId}/receipt` | Download the private receipt image | Any active member of the organization; authenticated, private/no-store response |
| POST | `/api/v1/organizations/{organizationId}/expenses/{expenseId}/review` | Legacy review action for an expense | Role-gated; current configured staged policy and active assignment rules are enforced by the approval decision flow |
| GET | `/api/v1/organizations/{organizationId}/approvals` | List expense approval queue | Expense approvals only; staged approval state is exposed on expense DTOs |
| POST | `/api/v1/organizations/{organizationId}/approvals/{approvalId}/assign` | Assign an open expense approval to an eligible organization reviewer | Finance administrator; idempotent; one active reviewer |
| POST | `/api/v1/organizations/{organizationId}/approvals/{approvalId}/delegate` | Delegate an approval to another eligible reviewer | Current assigned reviewer only; idempotent; delegation history retained |
| GET | `/api/v1/organizations/{organizationId}/approvals/{approvalId}/assignments` | Read assignment/delegation history | Active organization member |\n| GET | `/api/v1/organizations/{organizationId}/notifications` | List the signed-in member’s in-app notifications and unread count | Active organization member; recipient-scoped |\n| POST | `/api/v1/organizations/{organizationId}/notifications/{notificationId}/read` | Mark one notification as read | Notification recipient only |\n| POST | `/api/v1/organizations/{organizationId}/notifications/read-all` | Mark all of the caller’s notifications as read | Notification recipient only |\n| POST | `/api/v1/organizations/{organizationId}/notifications/{notificationId}/retry` | Retry a failed email delivery | Notification recipient only; sent messages cannot be retried |
| POST | `/api/v1/organizations/{organizationId}/approvals/{approvalId}/decision` | Decide an expense approval | Uses version check, append-only decision event, and active-reviewer enforcement when assigned |

## Organization settings API

Organization settings are organization-owned and separate from personal profile or account preferences. All active members may read the current settings and settings history. Only OWNER and ADMIN may update them. The update endpoint requires an expected organization version, an idempotency key, and a reason; it validates the IANA time-zone identifier and ISO 4217-style three-letter currency code, then commits the settings change and its immutable audit snapshot in one transaction. Fiscal-year selection uses the organization's configured timezone. Currency changes are rejected once expenses, budget plans, project budgets, expense policies, or non-zero department allocations exist, because silently re-denominating historical minor-unit values would corrupt financial meaning. Stale versions return `409 VERSION_CONFLICT`; reusing a key with a different payload returns `409 IDEMPOTENCY_KEY_REUSED`. PostgreSQL enforces active-member actors and prevents settings-event updates/deletes.

| Method | Path | Purpose | Access |
|---|---|---|---|
| GET | `/api/v1/organizations/{organizationId}/settings` | Read organization name, currency, timezone, fiscal-year start month, and configuration version | Active member |
| POST | `/api/v1/organizations/{organizationId}/settings` | Update organization profile and financial calendar settings | Owner / Admin; expectedVersion, reason, Idempotency-Key |
| GET | `/api/v1/organizations/{organizationId}/settings/history` | Read immutable settings change snapshots | Active member |

## Corporate integration registry API

The integration registry records an organization's request to set up an external provider; it does not claim that a provider is authenticated or connected. All active members may read the bounded registry and a record's immutable event history. Only OWNER and ADMIN may request or cancel setup. Provider keys are normalized slugs and categories are allow-listed. Requests are idempotent and versioned; cancelled requests may be re-opened with a new idempotency key. PostgreSQL enforces active same-organization actors, organization/provider identity, valid lifecycle transitions, and immutable audit events.

| Method | Path | Purpose | Access |
|---|---|---|---|
| GET | `/api/v1/organizations/{organizationId}/integrations` | List integration setup requests | Active member |
| GET | `/api/v1/organizations/{organizationId}/integrations/{integrationId}` | Read a request and immutable history | Active member |
| POST | `/api/v1/organizations/{organizationId}/integrations` | Request provider setup (providerKey, category, displayName, reason) | Owner / Admin; Idempotency-Key |
| POST | `/api/v1/organizations/{organizationId}/integrations/{integrationId}/cancel` | Cancel a pending setup request | Owner / Admin; expectedVersion, reason, Idempotency-Key |

Statuses distinguish `REQUESTED` and `CANCELLED` from `CONNECTED`, `DISCONNECTED`, and `ERROR`. The public API intentionally cannot mark a connection as connected. No API keys, OAuth tokens, bank credentials, or other secrets are accepted or returned; no secret reference is stored yet. OAuth authorization, provider callbacks, secret-manager integration, health checks, disconnect/revocation, and verified connection status require a provider adapter and remain release work. A record with status `REQUESTED` is a setup request only, not an active integration.

## Corporate budget API

Budget plans are organization-owned and separate from the legacy personal-finance `Budget` model. All writes require an active organization membership with a finance-administration role, an `Idempotency-Key`, and server-side validation. Money is stored as PostgreSQL `BIGINT` minor units.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/organizations/:organizationId/budgets` | List budget plans for the organization |
| GET | `/api/v1/organizations/:organizationId/budgets/:budgetId` | Read a plan, live actuals/commitments, and immutable revision history |
| POST | `/api/v1/organizations/:organizationId/budgets` | Create a draft plan with fiscal period and department allocations |
| POST | `/api/v1/organizations/:organizationId/budgets/:budgetId/revise` | Revise a draft or active plan using an expected version and reason |
| POST | `/api/v1/organizations/:organizationId/budgets/:budgetId/activate` | Activate a draft plan using an expected version |
| POST | `/api/v1/organizations/:organizationId/budgets/:budgetId/close` | Close an active plan using an expected version |

Each plan records its organization, fiscal year, period, currency, total, lifecycle status, creator, and optimistic version. Department allocations must reference departments in the same organization, be unique within the plan, and not exceed the plan total. Each creation, revision, activation, and closure writes an immutable `BudgetRevision` snapshot with action type, lifecycle status, actor, reason, idempotency key, and version. A stale expected version returns `409 VERSION_CONFLICT`; closed plans cannot be revised or reactivated. Revision, activation, and closure acquire the same organization-scoped PostgreSQL transaction advisory lock before reading the current plan state. This serializes period-changing revisions against activation and closure, so the overlap invariant is checked against the latest committed plan periods and statuses. Only one active budget may cover a given date at a time within an organization; overlapping activation attempts return `409 ACTIVE_BUDGET_PERIOD_OVERLAP`. Budget plan list responses are bounded to 100 records; a single-plan revision history is capped at the most recent 100 revisions. Department list reads, organization workspace discovery, and approval assignment history are likewise capped at 100 rows per request. The API exposes integer minor units only and never uses floating-point arithmetic for budget totals. Budget reads also calculate live performance from organization expenses within the plan's inclusive expense-date period and currency: approved expenses are actuals; pending, in-review, and changes-requested expenses are commitments; rejected expenses are excluded. The response includes total actuals, commitments, remaining budget, utilization, unallocated usage, and per-department allocation/actual/commitment/remaining values. These figures are derived from database-side grouping of the expense ledger at read time, not duplicated into mutable counters or computed by loading every matching expense row into application memory, so approval decisions immediately affect the next budget read. Values that cannot be represented safely as JSON integers fail with an explicit range error instead of being rounded.

## Frontend surface-to-domain map

| Frontend surface | Required backend domain | Current status |
|---|---|---|
| Overview | Organization, currency, budgets, departments, expenses, period aggregates | Partial: organization summary and department allocation endpoints exist; full overview composition and authenticated journey coverage remain |
| Budgets | Budget plans, periods, allocations, revisions, actuals | Implemented: versioned plans, department allocations, lifecycle, immutable revisions, and live actual/commitment calculations; comprehensive authenticated route coverage remains |
| Expenses | Expense, receipt metadata/storage, employee, department, policy evaluation, audit | Partial: expense records, decisions, immutable policy snapshots, and private receipt upload/download exist; a database/R2 storage adapter is implemented, while R2 credentials, lifecycle operations, and advanced expense audit remain |
| Approvals | Approval request, policy/routing, reviewer assignment, delegation, decision history | Partial: expense queue, single-reviewer assignment/delegation, and immutable assignment history exist; multi-step threshold policies and automatic routing remain |
| Notifications | Notification preferences, delivery state, read state, event source | Partial: organization-scoped inbox, unread/read operations, event notifications, and tracked Resend delivery/retry exist; preferences and background queue/scheduled retries remain |
| AI Personal Assistant | Organization-scoped tools, evidence snapshots, agent runs, approvals | Not implemented: the personal-finance agent runtime is not exposed as a corporate tenant API |
| Reports & Analytics | Organization-scoped period aggregates, spend breakdowns, and bounded expense CSV export | Partial: read-only reports and a finance-admin-only CSV export (maximum 10,000 rows) exist; durable snapshots, report definitions, and asynchronous export jobs remain future work |
| Financial Insights | Evidence-backed insight records and provenance | Not implemented: no corporate organization-scoped insight API exists |
| Departments | Department, cost center, manager, allocation, status | Partial: organization-scoped department records and budget allocations exist; richer cost-center, manager, and lifecycle workflows remain |
| Team & Access | Organization members, invitations, roles, permission checks | Implemented core API: membership persistence, role checks, invitations, and member-management endpoints exist; authenticated end-to-end coverage remains a release gate |
| Project Budgets | Project registry, department linkage, fiscal-year budgets, revisions, actuals and commitments | Partial: project registry, single-department linkage, fiscal-year budgets, revisions, and live actual/commitment calculations exist; multi-department allocations and project-level approvals remain |
| Vendor Management | Vendor registry, payment terms, contact metadata, manual risk level, lifecycle status, expense attribution, audit history | Partial: vendor registry, profile/status lifecycle, immutable events, and expense attribution exist; invoices, payment execution, compliance workflows, and vendor merge/deletion remain |
| Settings | Organization profile, fiscal calendar, currency, policies, integrations | Partial: organization profile, base currency, timezone, fiscal-year settings, audit history, expense policies, and a secret-free integration request registry exist; provider OAuth/secret lifecycle and broader settings surfaces remain |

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

## Vendor management

Vendors are organization-owned master records with a unique organization-scoped code, display/legal names, category, contact metadata, payment terms (0–365 days), default currency, manually maintained risk level, lifecycle status, version, and idempotency key. Finance administrators can create, update, and change status; all active organization members can read vendor records. Vendor profile updates and status changes require an expected version, a reason, and an idempotency key. Status transitions are constrained: ACTIVE may move to INACTIVE, UNDER_REVIEW, or BLOCKED; INACTIVE may move to ACTIVE, UNDER_REVIEW, or BLOCKED; UNDER_REVIEW may move to ACTIVE, INACTIVE, or BLOCKED; BLOCKED may move only to UNDER_REVIEW or INACTIVE. Every create/update/status change writes an immutable versioned vendor event with an actor and snapshot. PostgreSQL triggers enforce active same-organization actors and immutable event history.

Expenses may optionally reference a vendor. New expense submissions can reference only an ACTIVE vendor in the same organization; the database independently enforces that boundary. Changing a vendor to inactive, under review, or blocked does not rewrite historical expenses, but prevents new expense attribution. Vendor default currency is reference metadata only; expense amounts continue to use the organization currency and no FX conversion is performed. This API does not store bank account/payment credentials, initiate payments, reconcile invoices, or calculate vendor risk automatically. Vendor deletion and merge workflows are intentionally not exposed.

## Projects and project budgets

Projects are organization-owned and belong to exactly one department. Each project has a unique organization-scoped code, an active organization-member owner, lifecycle status, and optional date range. Project expenses are explicitly linked through nullable `Expense.projectId`; a database trigger enforces that the project, expense, and department belong to the same organization and that the expense department is the project's department. Expenses cannot be newly assigned to completed or cancelled projects. Existing department-only expenses remain valid and are not retroactively assigned.

A project can have one budget per fiscal year. Project budgets use integer minor-unit `BigInt` persistence, organization currency, period boundaries, idempotency keys, optimistic versioning, and immutable revision snapshots for create/revise/activate/close actions. Only draft budgets can be revised; activation checks for overlapping active periods under a project-scoped PostgreSQL advisory lock; only active budgets can be closed. Project status transitions are versioned and constrained (planned → active/cancelled, active → on-hold/completed/cancelled, on-hold → active/cancelled); terminal projects cannot be reopened. Active project budgets must be closed before a project can be completed or cancelled. Expense attribution, budget activation, and project closure serialize on the project advisory lock so a closing project cannot accept a new expense or budget activation concurrently. Project budget revision rows are database-enforced immutable. Actuals are approved project expenses; commitments are pending, in-review, and flagged expenses in the budget currency and inclusive date period. Remaining budget is total less actuals and commitments and can be negative when overspent. Performance is calculated from database-side expense aggregates at read time, not maintained in duplicated counters or computed by loading every matching expense row into application memory. Project and project-budget database triggers independently enforce same-tenant department, owner, project, creator, and revision-actor references. This iteration provides single-year project budget records and does not yet provide multi-currency project rollups, project cost allocations across multiple departments, or project-level approval workflows. Project budgets are a project-level reporting lens over the same expense ledger; do not add project and department totals together when reporting organization-wide spend.

## Consolidated organization activity feed

Finance administrators (OWNER, ADMIN, FINANCE_MANAGER) can read a consolidated audit/activity feed at `GET /api/v1/organizations/:organizationId/activity`. The endpoint merges the existing organization-scoped histories for expense submission/decisions and receipt uploads, corporate budget revisions, project budget revisions, vendor lifecycle events, integration lifecycle events, organization settings changes, and reviewer assignment/delegation. It is a read-only projection over those source records; it does not replace the underlying event/revision tables. Approval assignment entries are sourced from assignment history records, not a separate immutable event for every later assignment-status transition.

The feed supports `limit` (default 50, maximum 100), an opaque stable `cursor`, and an optional `resourceType` filter (`expense`, `receipt`, `budget`, `project_budget`, `vendor`, `integration`, `organization_settings`, `approval_assignment`, or `membership`). Ordering is newest-first with ID as a deterministic tie-breaker. Responses expose actor ID/name but not actor email, and money values in snapshots are serialized as integer minor-unit strings. All source queries are constrained by the active organization; viewers and employees cannot read this feed. Invitation and member lifecycle events are represented through the immutable membership-event stream. Receipt upload and deletion entries are backed by append-only receipt events and expose metadata only; object keys and binary content are never included.

## Corporate notifications and delivery tracking\n\nThe in-app notification inbox is scoped to the active organization and authenticated recipient. It exposes unread count, bounded listing, single-item read, and read-all operations. Listing defaults to 30 items and accepts an explicit integer `limit` from 1 through 100; malformed, fractional, zero, negative, or oversized values return `400 INVALID_PAGE_SIZE` before the notification query. Assignment/delegation events notify the assigned reviewer; expense decisions notify the original submitter. Notification creation is deduplicated by organization, recipient, and event key. Email is sent through the existing Resend adapter; delivery attempts are persisted separately with attempt number, provider, provider message ID, status, timestamp, and a sanitized failure reason. Email failure does not roll back the business action or remove the durable in-app notification. Recipients can retry a failed or pending delivery; already-sent notifications cannot be resent. A short in-flight guard prevents concurrent duplicate sends. PostgreSQL enforces that notification recipients and actors are active members of the same organization. This first iteration tracks notification email delivery; invitation emails continue using the existing invitation delivery flow and do not yet share the notification delivery ledger. A durable `corporate_notification_outbox` row is created idempotently in the same PostgreSQL transaction as the in-app notification and its originating expense-decision or reviewer-assignment/delegation mutation. The outbox dispatcher claims due rows with a conditional database update, processes at most 50 per run every two minutes, and records completion, retry scheduling, or a dead-letter state. Automatic email retries stop after five delivery attempts. A separate five-minute legacy notification scan remains as a recovery path for older notification rows or any enqueue path outside the transactional API. This guarantees atomic persistence of the covered business mutation, in-app notification, and email outbox record; provider delivery remains asynchronous and at-least-once. The recipient retry endpoint remains available. Delivery attempts are serialized with a PostgreSQL advisory lock and late provider responses are fenced so an older attempt cannot overwrite a newer retry. Provider delivery is still at-least-once: a provider acceptance followed by a lost response can result in a duplicate email, so this is not an exactly-once guarantee. The worker requires the Inngest production integration to be configured and its function sync to succeed.\n\n
## Multi-stage expense approvals

Finance administrators configure an organization approval policy at `/api/v1/organizations/:organizationId/policies/approvals`. The policy contains one to five ordered stages, each requiring either an active `APPROVER` or `FINANCE_MANAGER` membership. Policy writes use `expectedVersion` (zero for first creation) and replace the stage set transactionally; stale writes return `409 VERSION_CONFLICT`. Only OWNER, ADMIN, and FINANCE_MANAGER roles can read or manage this policy.

When an expense is submitted, the current policy stages are copied into immutable per-expense approval-step rows. Later policy edits do not rewrite in-flight expenses. The first stage is actionable immediately; after it approves, the expense remains `in_review` until every remaining stage is approved. The final approval changes the expense to `approved`. A rejection or change request ends the chain and sets the corresponding terminal review status. Every stage decision records its actor, decision, reason, and timestamp, and is committed in the same transaction as the expense version/status change. Decision transactions acquire the same expense-scoped PostgreSQL advisory lock used by reviewer assignment/delegation, then apply a conditional expense update against the submitted version and an open status. Concurrent decisions therefore serialize with assignment changes; a stale competing decision returns `409 VERSION_CONFLICT`, while a retry with the same idempotency key resolves to its existing immutable decision event. Stage roles are checked against the actor's active organization membership; OWNER and ADMIN can satisfy either configured stage, and FINANCE_MANAGER can satisfy an APPROVER stage. A stage cannot be configured unless an eligible active member exists. The submitter cannot review their own expense, and one person cannot approve multiple stages of the same expense (separation of duties). An assigned reviewer must also match any currently active reviewer assignment. Expenses submitted while no approval policy is configured retain the existing single-decision role-based flow. Existing expenses are not retroactively given approval steps.

The API exposes the snapshotted stage sequence and decision state in expense DTOs as `approvalStages`. When a stage completes and another remains, eligible active members are notified through the durable in-app notification inbox and email delivery tracker; the submitter and prior approvers are excluded from the next-stage recipient list. This is role-based staged approval, not amount-threshold routing; dynamic thresholds, named reviewer routing per stage, delegation expiry, and out-of-office behavior remain future work.

## Corporate approval assignment and delegation API\n\nOpen expense approvals may be assigned to one active reviewer. Organization finance administrators can assign or reassign an approval to an active OWNER, ADMIN, FINANCE_MANAGER, or APPROVER membership; the submitter cannot review their own expense. The currently assigned reviewer may delegate to another eligible member. Every assignment requires an idempotency key and reason. Assignment/delegation changes run in a transaction protected by an expense-scoped PostgreSQL advisory lock, retain immutable history (`ACTIVE`, `REPLACED`, `COMPLETED`), and are constrained by a partial unique index to one active assignment per expense. PostgreSQL triggers independently enforce same-organization expense, reviewer, and assigner membership constraints. When an approval has an active assignment, only that reviewer may decide it; the assignment is marked completed atomically with the decision. Existing unassigned approvals preserve the organization role-based decision behavior. The assignment history endpoint exposes reviewer, assigning actor, delegation origin, reason, state, and timestamp. This assignment/delegation API remains a single-active-reviewer assignment layer. It composes with the separate snapshotted multi-stage policy: an active assignment constrains who may decide the currently actionable stage. Amount-threshold routing, out-of-office rules, and scheduled delegation expiry remain future work.\n\n## Corporate expense receipts API\n\nReceipt uploads are organization-scoped and require an authenticated active member. The submitter may attach a receipt to their own expense; finance administrators and approvers may attach one to an expense in their organization. Uploads are multipart form data with the `file` field. The server validates actual file signatures (not the browser MIME claim), accepts JPEG/PNG/WebP only, and caps each file at 5 MB. Only one receipt may be attached to an expense; a second upload returns `409 RECEIPT_ALREADY_EXISTS`. Expense list responses expose metadata only (`fileId`, file name, content type, size, upload timestamp); receipt bytes are never embedded in expense JSON. The download endpoint re-checks organization membership and returns an attachment with `private, no-store` caching and `nosniff`. The submitter or a finance/approval role may remove the attached receipt through `POST /api/v1/organizations/:organizationId/expenses/:expenseId/receipt-delete`; the receipt row is conditionally deleted and an append-only `DELETED` metadata event is committed in the same transaction. A concurrent removal returns `409 RECEIPT_CHANGED_CONCURRENTLY`. R2 object deletion is attempted after the database transaction; if it fails, the API reports `storageCleanup: pending` and the private object key remains in the internal audit event for operational reconciliation. The default storage provider remains PostgreSQL `BYTEA` for backward compatibility. A private Cloudflare R2 adapter is available when `CORPORATE_RECEIPT_STORAGE_PROVIDER=r2` and all four server-only variables are configured: `CLOUDFLARE_R2_ACCOUNT_ID`, `CLOUDFLARE_R2_BUCKET`, `CLOUDFLARE_R2_ACCESS_KEY_ID`, and `CLOUDFLARE_R2_SECRET_ACCESS_KEY`. The adapter uses S3 Signature Version 4 over HTTPS, tenant-scoped opaque object keys, a private bucket, and authenticated server-side downloads (no public URLs or browser credentials). The metadata row records `storageProvider` and `objectKey`; legacy `database` rows retain their existing bytes and remain readable. Both storage modes verify SHA-256 on download, and R2 downloads also verify the stored size. If an R2 upload succeeds but metadata persistence fails, the API attempts to delete the orphaned object. R2 is not considered enabled or production-verified until the bucket and credentials are configured and an authenticated preview upload/download test passes. Replacement, retention, automated orphan reconciliation, and migration of existing BYTEA receipts remain lifecycle work.\n\n## Expense policy API

- `GET /api/v1/organizations/:organizationId/policies/expenses` returns the current policy or an explicit version-zero default.
- `POST /api/v1/organizations/:organizationId/policies/expenses` creates or updates the policy using `expectedVersion` (zero for first creation); stale versions return `409 VERSION_CONFLICT`. PostgreSQL also enforces that both policy actors are active members of the same organization.
- Policy fields: `maxExpenseMinor` (nullable integer minor units) and `allowedCategories` (empty means unrestricted). OWNER, ADMIN, and FINANCE_MANAGER roles may manage policies.
- Expense submission evaluates the current policy and stores an immutable `policyVersion` plus structured `policyFlags` snapshot on the expense. An amount above the configured maximum or a category outside the allowlist is flagged for reviewer attention; it is not silently rejected or auto-approved. Later policy edits do not rewrite historical evaluations. The expense insert, same-organization department/project/vendor validation, policy evaluation, and creation of the ordered approval-stage snapshot commit in one database transaction. A failure while persisting any approval stage rolls back the expense insert; retrying the same idempotency key returns the existing expense and does not duplicate stages. Reusing the key for a different expense payload returns `409 IDEMPOTENCY_KEY_REUSED`.

## Required implementation order

1. **Tenant foundation:** organization currency/fiscal calendar, membership persistence, role matrix, server-side role checks, invitation lifecycle, and member administration. PostgreSQL cross-tenant integrity tests now exercise these database constraints; authenticated Clerk end-to-end and route-level tenant-isolation coverage remain release gates.
2. **Financial core:** versioned corporate budget plans, fiscal periods, department allocations, lifecycle transitions, and immutable revision snapshots are implemented in progress; budget actuals and commitments are implemented; versioned expense-policy evaluation and immutable policy snapshots are implemented; advanced receipt lifecycle (replacement/deletion/retention and external object storage) and expense audit expansion remain.
3. **Financial core expansion:** project and project-budget APIs, expense-to-project attribution, actual/commitment reconciliation, and database tenant-integrity guards are implemented; advanced multi-department project allocations, project-level approvals, and immutable expense audit expansion remain.
4. **Approvals:** expense decisions, role checks, versioning, idempotency, one active reviewer, reassignment, delegation, immutable assignment history, and snapshotted role-based multi-stage approval policies (one to five stages) are implemented. Amount-threshold routing, out-of-office rules, and scheduled delegation expiry remain.
5. **Operations:** vendor lifecycle, notification inbox and delivery tracking, organization settings/audit history, secret-free integration request registry, durable notification outbox, and consolidated organization activity feed are implemented. Invitation delivery ledger unification, provider OAuth/secret lifecycle, verified connection health, and ensuring future notification-producing mutations use the transaction-scoped outbox helper remain.
6. **Intelligence:** bounded read-only organization reporting and a synchronous, capped CSV expense export are implemented. Persisted report definitions/snapshots, asynchronous export jobs, evidence-backed financial insights, and approved organization-scoped agent tools remain.
7. **Frontend integration:** API contract parity, Clerk token provider, authenticated cross-origin E2E coverage, preview-environment verification, observability dashboards/alerts, and operational runbooks remain release work.

## Authenticated corporate preview E2E

A separate real-network E2E suite is available through `npm run test:e2e:corporate`. It does not mock Clerk or the API route. Configure these environment variables locally or in a protected CI environment (never commit token values):

- `CORPORATE_E2E_BASE_URL`: deployed backend preview origin.
- `CORPORATE_E2E_BEARER_TOKEN`: fresh Clerk session JWT for a real test user.
- `CORPORATE_E2E_ORGANIZATION_ID`: organization the user actively belongs to.
- `CORPORATE_E2E_FOREIGN_ORGANIZATION_ID`: a different organization the same user does not belong to.
- `CORPORATE_E2E_FRONTEND_ORIGIN` (optional): expected frontend origin for the CORS preflight check.

The suite verifies a successful authenticated overview read, cross-organization denial, invalid-token denial, missing-session denial, and optionally the configured CORS origin. It is intentionally skipped when required variables are absent; a skipped run is not evidence of authenticated production readiness. A fresh Clerk token and an actual preview deployment are required to complete this release gate.

## Release gates

- Keep this API in preview until membership administration/invitations, comprehensive tenant-isolation tests, provider-specific integration adapters, and authenticated Clerk end-to-end tests are complete. Member removal and explicit ownership transfer are implemented on the feature branch but still require real authenticated preview verification.
- A schema migration must be additive, reviewed, tested against PostgreSQL, and accompanied by rollback/recovery notes.
- Verify that one tenant cannot read, mutate, enumerate, or infer another tenant's resources.
- Verify currency consistency, integer-minor-unit arithmetic, period boundaries, idempotent retries, optimistic concurrency, and audit immutability.
- Never report a page as live until its endpoint, persistence, authorization, and end-to-end journey are verified.

## Corporate reporting API

Reporting is available through read-only endpoints under `/api/v1/organizations/:organizationId/reports`. Every request requires an active organization membership; every database aggregation includes the authorized organization ID and the organization's current base currency. Reports do not read personal-finance accounts or transactions.

All report endpoints require both `from` and `to` query parameters in strict `YYYY-MM-DD` format. The range is inclusive and interpreted as UTC calendar dates. The maximum range is 24 months. Responses include the requested period, UTC boundaries, organization currency, and generation timestamp. Amounts are integer minor units; no floating-point money arithmetic or foreign-exchange conversion is performed.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/organizations/:organizationId/reports/overview?from=YYYY-MM-DD&to=YYYY-MM-DD` | Actual, committed, rejected, and other totals with expense counts |
| GET | `/api/v1/organizations/:organizationId/reports/department-spend?from=...&to=...` | Spend breakdown by organization department |
| GET | `/api/v1/organizations/:organizationId/reports/project-spend?from=...&to=...` | Spend breakdown by attributed project; expenses without a project are excluded |
| GET | `/api/v1/organizations/:organizationId/reports/vendor-spend?from=...&to=...` | Spend breakdown by attributed vendor; expenses without a vendor are excluded |
| GET | `/api/v1/organizations/:organizationId/reports/category-spend?from=...&to=...` | Spend breakdown by expense category |
| GET | `/api/v1/organizations/:organizationId/reports/expenses/export.csv?from=YYYY-MM-DD&to=YYYY-MM-DD` | Download an organization-scoped CSV expense export; OWNER, ADMIN, and FINANCE_MANAGER only; maximum 10,000 rows |

Status semantics are consistent across reports: approved expenses are actuals; pending, in-review, and flagged expenses are commitments; rejected expenses are reported separately and excluded from actual/committed totals. Unknown future statuses are isolated in an `other` bucket. Project and department reports are alternate views of the same expense ledger and must never be added together to produce organization-wide spend. Vendor default currency is metadata only and does not trigger FX conversion.

Report endpoints are live ledger aggregations, not persisted report snapshots. The expense CSV export uses the organization's base currency and the same inclusive UTC date window, returns no more than 10,000 rows, and rejects larger exports with `413 EXPORT_TOO_LARGE` so callers can narrow the range. Export access is restricted to OWNER, ADMIN, and FINANCE_MANAGER roles because the file includes submitter email and expense business-purpose details. CSV cells are quoted and formula-like text is neutralized to reduce spreadsheet formula injection risk. Downloads are marked `private, no-store` and do not include receipt bytes. Scheduled snapshots, report definitions, asynchronous export jobs, and evidence-backed financial insights remain future work. The API rejects invalid or oversized date ranges rather than silently broadening them.

## Expense and approval list pagination

`GET /api/v1/organizations/:organizationId/expenses` and `GET /api/v1/organizations/:organizationId/approvals` use cursor pagination. The default page size is 50; callers may request 1–100 records with `limit`. PostgreSQL indexes cover organization/creation ordering and the status- and department-filtered cursor paths. Responses include `page.nextCursor` (the final returned expense ID when another page exists) and `page.total` (the count matching the active organization and filters). Pass `cursor` unchanged to fetch the next page. Cursors are verified against the same organization before use. Results are ordered by creation time descending with ID as a deterministic tie-breaker. Status, department, and text filters are applied in the database before pagination. Summary counts and minor-unit totals are calculated with database aggregation over the filtered result set, not from the current page. Invalid page sizes and unknown or cross-organization cursors are rejected. The overview endpoint calculates fiscal-period approved spend and pending-approval counts with organization-scoped database aggregates; it fetches only the requested recent-expense slice (default 5, maximum 50) with a narrow projection. `recentExpenseLimit` outside 1–50 and unsupported `expenseStatus` values are rejected before data reads. Overview dashboard totals therefore do not load the full expense history into application memory. The paginated list endpoints likewise do not load the full expense history into application memory.


### Member removal and retention

Member removal is a soft lifecycle transition to `REMOVED`; it never deletes the user or membership row. This preserves expense submitter references, immutable audit history, project/budget attribution, and other financial records. The operation requires a reason and writes `MEMBER_REMOVED` in the same transaction as the conditional status update. Self-removal and owner removal are blocked; only the owner may remove an administrator. Active approval assignments and active/planned/on-hold project ownership must be reassigned before removal. Repeated removal returns a conflict. Ownership transfer is a separate explicit transaction: the selected active member becomes OWNER, the previous owner becomes ADMIN, and the organization owner pointer changes atomically with an immutable `OWNER_TRANSFERRED` event. No implicit owner promotion or deletion is performed.
