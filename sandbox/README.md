# SolveX isolated execution sandbox

This image executes submitted JavaScript only inside the Docker isolation boundary configured by `IsolatedExecutionSandbox`.

## Build

Use a Node image reference pinned to an immutable digest; do not use a floating tag:

```sh
docker build --build-arg NODE_BASE_IMAGE='node:<approved-version>@sha256:<verified-digest>' -f sandbox/Dockerfile -t solvex-sandbox:local sandbox
docker image inspect solvex-sandbox:local --format '{{index .RepoDigests 0}}'
```

Set `SOLVEX_SANDBOX_IMAGE` to the resulting registry image digest. The runtime refuses tag-only references.

## Runtime boundary

The host runner starts containers with no network, read-only root filesystem, a bounded tmpfs, non-root UID, all Linux capabilities dropped, no-new-privileges, memory and swap caps, CPU quota, PID limit, bounded output, and a hard timeout. Docker daemon access is required on the host. The image does not contain application credentials.

The entrypoint reads at most 100 KB from stdin and runs it as a child Node process with a 15-second timeout and bounded output. This is a constrained code-execution harness, not a proof that arbitrary programs are correct. Review the host kernel, Docker daemon, image provenance, and runtime policy before treating it as a production security boundary.

## Pinned base image (verified 2027-01-01)

Node 26.15.1 LTS, multi-arch index digest (amd64 + arm64):

```sh
NODE_BASE_IMAGE='node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214'
docker build --build-arg NODE_BASE_IMAGE="$NODE_BASE_IMAGE" -f sandbox/Dockerfile -t solvex-sandbox:stage6 sandbox
```

Per-arch manifests: amd64 `sha256:4efb752c7d33702f7c9411ee09342c53b41dacc97fa06620593b20c33521bc7c`,
arm64 `sha256:d1aff197736cf157bfd9c3a3a652e2d6b96e1c2bb00f4294343db14884f266ed`.
esbuild is pinned at 0.28.2 in the Dockerfile.

## Remote Docker host (free: Oracle Cloud Always Free ARM)

`scripts/oracle-docker-host-setup.sh <public-ip>` provisions an Oracle Ampere A1
(Ubuntu 24.04 aarch64) host: dockerd mutual-TLS on tcp 2376 only, client bundle,
keepalive cron vs idle reclamation, sandbox image build, worker env template.
The enterprise worker requires `DOCKER_HOST=tcp://<host>:2376`,
`DOCKER_TLS_VERIFY=1`, `DOCKER_CERT_PATH=<bundle dir>`, and digest-pinned
`SOLVEX_SANDBOX_IMAGE`; anything else fails closed and Stage 6 records BLOCKED.

## Pinned base image (verified 2027-01-01)

Node 26.15.1 LTS, multi-arch index digest (amd64 + arm64):

```sh
NODE_BASE_IMAGE='node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214'
docker build --build-arg NODE_BASE_IMAGE="$NODE_BASE_IMAGE" -f sandbox/Dockerfile -t solvex-sandbox:stage6 sandbox
```

Per-arch manifests: amd64 `sha256:4efb752c7d33702f7c9411ee09342c53b41dacc97fa06620593b20c33521bc7c`,
arm64 `sha256:d1aff197736cf157bfd9c3a3a652e2d6b96e1c2bb00f4294343db14884f266ed`.
esbuild is pinned at 0.28.2 in the Dockerfile.

## Remote Docker host (free: Oracle Cloud Always Free ARM)

`scripts/oracle-docker-host-setup.sh <public-ip>` provisions an Oracle Ampere A1
(Ubuntu 24.04 aarch64) host: dockerd mutual-TLS on tcp 2376 only, client bundle,
keepalive cron vs idle reclamation, sandbox image build, worker env template.
The enterprise worker requires `DOCKER_HOST=tcp://<host>:2376`,
`DOCKER_TLS_VERIFY=1`, `DOCKER_CERT_PATH=<bundle dir>`, and digest-pinned
`SOLVEX_SANDBOX_IMAGE`; anything else fails closed and Stage 6 records BLOCKED.
