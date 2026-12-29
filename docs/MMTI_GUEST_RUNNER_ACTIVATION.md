# Guest runner + MMTI Docker Engine activation

## Milestone status labels (do not collapse)

| Label | Meaning |
|-------|---------|
| **CODE COMPLETE** | Diagnostics module, grant HTTP helper, solution-jobs wiring, tests on branch |
| **TESTS PASSING** | Unit tests green locally / in CI |
| **PR OPEN** | Pull request against main exists |
| **MERGED** | Merge commit on main |
| **DEPLOYED** | Render (or equivalent) serves the merge commit |
| **LIVE VERIFIED** | Live grant endpoint returns expected 503 diagnostics when runner is not verified |
| **HOST VERIFIED** | Dedicated MMTI Docker Engine live on private :2376 with mTLS + authz |
| **EXECUTION VERIFIED** | Runner `/healthz` reports EXECUTION_VERIFIED / PASS / empty missing |

Later milestones are **not** proven by earlier ones.

## A. Code integration

- `src/enterprise/guest-runner-readiness.ts` — structured non-secret reason codes
- `src/enterprise/guest-test-grant-http.ts` — probe-before-grant HTTP helper
- `src/enterprise/solution-jobs.ts` — wired via `scripts/apply-solution-jobs-readiness.sh` (surgical patch; no wholesale rewrite)
- Tests: `guest-runner-readiness.test.ts`, `guest-test-grant-http.test.ts`

Diagnostic reason codes (no secrets):

- `SOLVEX_GUEST_EXECUTION_ENABLED_NOT_TRUE`
- `SOLVEX_GUEST_RUNNER_URL_NOT_CONFIGURED`
- `SOLVEX_GUEST_RUNNER_URL_INVALID`
- `SOLVEX_GUEST_RUNNER_URL_SCHEME_UNSUPPORTED`
- `GUEST_RUNNER_HEALTHZ_UNREACHABLE`
- `GUEST_RUNNER_HEALTHZ_HTTP_*`
- `GUEST_RUNNER_STATUS_NOT_EXECUTION_VERIFIED`
- `GUEST_RUNNER_READINESS_NOT_EXECUTION_VERIFIED`
- `GUEST_RUNNER_EXECUTION_PROBE_NOT_PASS`
- `GUEST_RUNNER_REPORTS_MISSING_CONFIG`

Unverified runner → HTTP **503**, structured reason, no grant token, no execution identity, no sandbox start.

## B. Render deployment

After merge to `main`, confirm Render tracks `main` and the merge commit. Smoke the grant route with execution **disabled** and expect 503 + safe reason. Do **not** set `SOLVEX_GUEST_EXECUTION_ENABLED=true` only to force 201.

## C–F. Host / runner / grant / receipt

Require independent proof on the SOLVEX host:

1. MMTI engine running (`deploy/mmti/engine`)
2. Private **:2376** mTLS + `solvex-mmti-authz`
3. Live engine ID on the runner
4. Digest-pinned sandbox preloaded (operator socket)
5. Runner health: `execution_verified` / `EXECUTION_VERIFIED` / `PASS` / `missing: []`
6. Then configure `SOLVEX_GUEST_RUNNER_URL` and only then `SOLVEX_GUEST_EXECUTION_ENABLED=true`
7. Real grant 201, isolated sandbox run, signed receipt verification

Render private services cannot host `dockerd`.
