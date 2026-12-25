# Dedicated MMTI Docker engine

This is the host-level Docker engine for the two MMTI tracks. It is not a Render web service, and it is not started by `deploy/mmti/compose.yaml`. Compose clients connect to an engine that is already running here.

The engine listens only on a private `tcp://<address>:2376` endpoint with mutual TLS. `dockerd` loads `solvex-mmti-authz`. That plugin allows the guest-runner certificate to create, start, kill, inspect, and remove containers named `solvex-sandbox-<uuid>` from the pinned sandbox image, with no network, a read-only root, dropped capabilities, and no host mounts. It denies image pulls, volume and network administration, `exec`, and any reference to `daisy-mmti-memory-data` or the Docker socket. Any other TLS certificate is denied. The local Unix socket remains the operator socket and must not be mounted into Daisy or the guest runner.

## Operator inputs

Do not commit these values:

- `/certs/ca.pem`, `/certs/server-cert.pem`, `/certs/server-key.pem`
- `SOLVEX_DOCKER_BIND`: a private address and port `2376`, such as `10.8.0.4:2376` or `[fd00:1:2::8]:2376`
- `SOLVEX_ENGINE_SANDBOX_IMAGE_ALLOWLIST`: comma-separated `repository@sha256:<64 hex>` references
- `SOLVEX_ENGINE_RUNNER_CERT_CN`: the runner client certificate CN, default `solvex-guest-runner`

`SOLVEX_GUEST_DOCKER_ENGINE_ID` is the engine ID shown by `docker info` after the daemon starts. Set that on the guest runner. It is not invented by this directory.

## Install

Copy `authz-policy.mjs`, `authz-plugin.mjs`, `engine-bind.mjs`, and `entrypoint.sh` to `/opt/solvex-mmti-engine/` on the dedicated host. Install `solvex-mmti-engine.service` only on that host. The entrypoint exits unless the private bind, TLS files, and sandbox allowlist are present. It does not generate certificates.

A digest-pinned image build is optional and only for that same host:

```sh
docker build --build-arg DOCKER_BASE_IMAGE='docker:27-dind@sha256:<verified-digest>' -f deploy/mmti/engine/Dockerfile deploy/mmti/engine
```

Building this image does not install the engine and does not enable guest execution. Keep `SOLVEX_GUEST_EXECUTION_ENABLED=false` until the live engine ID, preloaded sandbox image, authorization checks, and backup/restore of `daisy-mmti-memory-data` have been verified on the host.
