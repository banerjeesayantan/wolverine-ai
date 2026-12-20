# Dependency vulnerability audit (npm audit, 2026-12-18)

| Stage | Total | Critical | High | Moderate | Low | Production-only |
|---|---|---|---|---|---|---|
| Before (Phase 3 branch) | 55 | 6 | 26 | 22 | 1 | 31 |
| After semver-compatible `npm audit fix` | 23 | 4 | 7 | 11 | 1 | 5 |

The fix changed **only `package-lock.json`**; `package.json` ranges are untouched. Notable in-range moves:
`@clerk/nextjs` 6.39.12, `inngest` 3.54.2, `@arcjet/next` 1.17.0 (was `1.0.0-alpha.34`; every export this app uses was verified present and the rule set constructs), plus ~30 transitive packages.
All 84 tests and lint pass after the change. `next build` compiles and type-checks; it stops only at "collect page data" because the Prisma client cannot be generated in the review sandbox.

## Remaining production findings — need approval (each is a version change outside the declared range)

| Package | Severity | Why it remains | Proposed action | Risk |
|---|---|---|---|---|
| `next` 15.0.5 (pinned exactly) | **critical** | Pin prevents any fix; advisory list includes Server Actions DoS and others. Audit reports a fix at 15.5.31 | Bump to the latest **15.x** patch/minor, same major. Also move `react`/`react-dom` from the `19.0.0-rc` range to stable 19 (already resolved to 19.0.0) and align `eslint-config-next` | Low-medium; needs a full manual smoke test (auth, dashboard, transaction form, receipt scan) |
| `postcss`, `sharp` | high | Bundled/dependent via `next` | Fixed by the `next` bump | — |
| `zod` 3.x | high (DoS: memory on oversized constrained arrays) | Fix is zod 4 (breaking API) | **Mitigated in code** (`parseIdList` caps length before zod). Upgrade to zod 4 later with `@hookform/resolvers` check | Medium if upgraded |
| `prismjs` via `@react-email/components` 0.0.30 | moderate | Fix is `@react-email/components` 1.x (major) | Upgrade when the email templates are next touched; only used to render emails server-side | Low-medium |

## Dev-only findings (not shipped to production)
- `vitest` 2.x (+ `vite`, `tinypool`, `esbuild`): critical/high advisories apply to the Vitest UI/dev server, which this project does not run. Upgrading to the current Vitest major is low risk (tests are plain) — propose doing it with approval.
- `react-email` 3.0.3 (CLI preview tool) and `eslint-config-next` transitive packages: dev tooling only.

## Recommendation / order
1. Approve `next` → latest 15.x (+ stable React): clears the only production critical.
2. Approve `vitest` major bump (dev-only).
3. Defer `zod` 4 and `@react-email/components` 1.x to a dedicated dependency PR.

## Update after the approved upgrades (`next` 15.5.31, `vitest` 5)

| Stage | Total | Critical | High | Moderate | Low | Production-only |
|---|---|---|---|---|---|---|
| After `next` + `vitest` upgrades | 17 | 1 | 6 | 9 | 1 | 7 (critical: 0, high: 3, moderate: 4) |

Remaining production findings: @react-email/code-block, @react-email/components, inngest, next, postcss, prismjs, zod. The `zod` finding is mitigated in code by `parseIdList` (list size is bounded before validation); upgrading to zod 4 is a separate, breaking change. `@react-email/*` and `prismjs` are used only to render email templates on the server. Review each with `npm audit --omit=dev` before release.


## Current production audit — 2026-12-20

A fresh `npm audit --omit=dev` from the main-based completion branch reports **7 production findings: 3 high and 4 moderate**. The report includes vulnerable PostCSS pulled through Next.js, Zod 3.x pulled by the application/Inngest dependency graph, and PrismJS pulled through the older React Email components package.

PR [#4](https://github.com/banerjeesayantan/wolverine-ai/pull/4) is the dependency-remediation candidate:
- Next.js 15.5.31 → 16.4.5 (moves beyond the affected Next/PostCSS range).
- Zod 3.x → 4.6.7 (addresses the constrained-collection memory exhaustion advisory; application tests must remain green).
- `@react-email/components` 0.0.30 → 1.0.12 and PrismJS 1.29 → 1.30.0.
- ESLint 8 → 10 and Vitest 5 / Vite 8 updates.

The final dependency candidate was validated on the mirror branch `fix/pr4-validation` with the same package manifest, lockfile, application layout and ESLint rules as PR #4 (the only difference is a comment in the ESLint config). GitHub Actions passed clean install, lint, all 163 unit tests, production build, PostgreSQL integration tests, and `npm audit --omit=dev` reported **0 vulnerabilities**. PR #4 remains open and unmerged; its head is the corresponding dependency branch and should be reviewed before merging.
