# Guest runner + MMTI Docker Engine activation

## Layers (keep separate)

| Layer | What it means |
|-------|----------------|
| **Code readiness** | Diagnostics module + grant HTTP helper + tests on this branch |
| **Host Docker Engine** | `deploy/mmti/engine` systemd unit on the SOLVEX machine |
| **Engine identity + mTLS** | Live engine ID + runner client certs on private `:2376` |
| **Digest-pinned sandbox** | Image preloaded via operator socket |
| **Runner execution probe** | `/healthz` returns `EXECUTION_VERIFIED` / `PASS` / `missing: []` |
| **Grant issuance** | Kinetic `POST .../guest-test-grants` returns 201 only after the above |
| **Signed execution receipt** | Independent verification of a real sandbox run |

## Why guest-test-grant returns 503

1. `SOLVEX_GUEST_EXECUTION_ENABLED` must be `true`.
2. `SOLVEX_GUEST_RUNNER_URL` must be set.
3. `GET {URL}/healthz` must return HTTP 200 with `status=execution_verified`, `readiness=EXECUTION_VERIFIED`, `executionProbe=PASS`, `missing=[]`.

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

## Apply solution-jobs wiring (required before merge of full integration)

```bash
bash scripts/apply-solution-jobs-readiness.sh
# or: git apply src/enterprise/patches/solution-jobs-readiness.patch
npx tsx --test src/enterprise/guest-runner-readiness.test.ts src/enterprise/guest-test-grant-http.test.ts
```

Optional HTTP helper: `issueCustomerGuestTestGrantHttp` in `src/enterprise/guest-test-grant-http.ts` returns the same diagnostic 503 shape without issuing tokens when readiness fails.

## Host engine (owner)

1. `sudo sh deploy/mmti/engine/install-on-host.sh`
2. Record live engine ID; set `SOLVEX_GUEST_DOCKER_ENGINE_ID` on the runner
3. Preload digest-pinned sandbox via **operator** socket
4. Configure runner mTLS + private network route to `:2376`
5. Confirm `/healthz` EXECUTION_VERIFIED
6. Only then set `SOLVEX_GUEST_EXECUTION_ENABLED=true`

Render private services cannot host `dockerd`. Do not invent engine IDs or claim live execution from unit tests alone.
