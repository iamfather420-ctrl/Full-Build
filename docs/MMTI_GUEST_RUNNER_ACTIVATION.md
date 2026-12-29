# Guest runner + MMTI Docker Engine activation

## Why guest-test-grant returns 503

Kinetic issues customer grants only when all of the following are true:

1. `SOLVEX_GUEST_EXECUTION_ENABLED=true` on the Kinetic/enterprise API process.
2. `SOLVEX_GUEST_RUNNER_URL` points at the guest-runner base URL.
3. `GET {SOLVEX_GUEST_RUNNER_URL}/healthz` returns HTTP 200 with:
   - `status: "execution_verified"`
   - `readiness: "EXECUTION_VERIFIED"`
   - `executionProbe: "PASS"`
   - `missing: []`

If any check fails, grant issuance fails closed with `CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE`. The diagnostic probe reports a reason code such as:

- `SOLVEX_GUEST_EXECUTION_ENABLED_NOT_TRUE`
- `SOLVEX_GUEST_RUNNER_URL_NOT_CONFIGURED`
- `GUEST_RUNNER_HEALTHZ_UNREACHABLE`
- `GUEST_RUNNER_HEALTHZ_HTTP_503`
- `GUEST_RUNNER_REPORTS_MISSING_CONFIG` (includes runner `missing[]` codes)

## Dedicated Docker Engine (not Render)

Render private services cannot host `dockerd`. The engine is the host-level unit in `deploy/mmti/engine/`:

1. Install on the SOLVEX machine: `sudo sh deploy/mmti/engine/install-on-host.sh`
2. Private mTLS listener on port **2376**
3. Plugin `solvex-mmti-authz`
4. Record real engine ID: `docker --host unix:///run/solvex-mmti-engine/docker.sock info`
5. Preload digest-pinned sandbox image via the **operator** socket (runner cert cannot pull)
6. Set on the guest runner: `DOCKER_HOST`, `DOCKER_TLS_VERIFY=1`, `DOCKER_CERT_PATH`, `SOLVEX_GUEST_DOCKER_ENGINE_ID`, image, policy, receipt keys, DB URL, artifact store

Compose clients use `deploy/mmti/compose.yaml` against that engine. `autoDeploy` for the Render blueprint stays **false** until the engine path is proven.

## Dual tracks

| Track | Component |
|-------|-----------|
| Customer execution | Guest runner + signed Kinetic dispatch |
| Daisy recursive memory | Daisy workers + `daisy-mmti-memory-data` volume |

Neither track is proof. Receipts require independent verification.

## Do not enable until live checks pass

Keep `SOLVEX_GUEST_EXECUTION_ENABLED=false` until engine ID match, mTLS, authz allow/deny, sandbox self-test, signed receipt, replay and cross-tenant rejection are proven on the host.
