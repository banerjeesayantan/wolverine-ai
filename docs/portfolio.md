# Portfolio notes

## Resume entry (use only the lines you have verified yourself)

**Wolverine AI: financial intelligence and agentic operations platform** (Next.js, PostgreSQL/Prisma, Gemini, Inngest)
- Hardened an open-source finance app: fixed authorization gaps (user scoping, account ownership), moved money arithmetic to Decimal, made balance updates atomic, and made recurring postings idempotent with compare-and-set; added a transactional audit trail.
- Built a deterministic analytics engine (cash flow, median/MAD anomaly detection, explainable forecasts) and a grounded AI layer that validates Gemini output against a schema and rejects any figure not present in the verified data.
- Implemented three tool-using agents with per-agent tool allow-lists, schema-validated inputs, user-scoped expiring approvals for consequential actions, retries, step logs and token tracking.
- Added multi-currency accounts, stored exchange-rate history with as-of lookups, portfolio valuation and exposure analysis.
- 160+ unit tests plus integration tests that verify concurrency guarantees (exactly-once recurring posting and approvals, atomic balances) against real PostgreSQL, a CI pipeline, and static guard tests that fail when a server action lacks authentication.

Replace the test count with the number `npm test` reports for you, and drop any bullet you have not run end to end.

## Demo script (5 minutes)
1. Command Center with a few months of data: net, cash-flow chart, forecast.
2. Add a large unusual expense; show it flagged with the reason.
3. Set a small budget; run Budget Monitor; show the alert and the pending approval; open Risk & Audit.
4. Approve; show the budget change and the execution step log.
5. FX page: EUR account valued in USD with the rate date; point out the excluded-currency warning when a rate is missing.
6. Show the grounding test (`tests/unit/insights.test.js`) rejecting an invented number.

## Trade-offs worth explaining
- Agents are deterministic workflows that call tools; the LLM only explains verified numbers. This avoids unreviewable autonomous behaviour in a financial context.
- Services take `db` as a parameter, so rollback, idempotency and ownership rules are unit-testable without a database, at the cost of needing a real-DB integration pass (see the verification checklist).
- Forecasting is a transparent moving average that refuses to guess with little history, not a black-box model.
- Reference FX rates are informational; the app never moves money.
