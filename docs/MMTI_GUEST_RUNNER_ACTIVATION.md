# Guest runner + MMTI Docker Engine activation

## Why guest-test-grant returns 503

Kinetic issues customer grants only when:

1. `SOLVEX_GUEST_EXECUTION_ENABLED=true` on the Kinetic/enterprise API process.
2. `SOLVEX_GUEST_RUNNER_URL` points at the guest-runner base URL.
3. `GET {SOLVEX_GUEST_RUNNER_URL}/healthz` returns HTTP 200 with:
   - `status: "execution_verified"`
   - `readiness: "EXECUTION_VERIFIED"`
   - `executionProbe: "PASS"`
   - `missing: []`

Otherwise grant issuance fails closed with `CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE`.

After applying `src/enterprise/patches/solution-jobs-readiness.patch`, the 503 `reason` includes a diagnostic code such as:

- `SOLVEX_GUEST_EXECUTION_ENABLED_NOT_TRUE`
- `SOLVEX_GUEST_RUNNER_URL_NOT_CONFIGURED`
- `GUEST_RUNNER_HEALTHZ_UNREACHABLE`
- `GUEST_RUNNER_HEALTHZ_HTTP_503`
- `GUEST_RUNNER_REPORTS_MISSING_CONFIG` (includes runner `missing[]` codes)

## Dedicated Docker Engine (not Render)

Render private services cannot host `dockerd`. Use the host unit in `deploy/mmti/engine/`:

1. `sudo sh deploy/mmti/engine/install-on-host.sh`
2. Private mTLS on port **2376** + `solvex-mmti-authz`
3. Record engine ID from the live daemon; set `SOLVEX_GUEST_DOCKER_ENGINE_ID` on the runner
4. Preload digest-pinned sandbox via the **operator** socket
5. Configure runner `DOCKER_HOST`, certs, policy, receipt keys, DB URL, artifact store

Keep `SOLVEX_GUEST_EXECUTION_ENABLED=false` until engine ID match, mTLS, authz allow/deny, and sandbox self-test pass live.

## Apply grant wiring

```bash
git apply src/enterprise/patches/solution-jobs-readiness.patch
npx tsx --test src/enterprise/guest-runner-readiness.test.ts
```
