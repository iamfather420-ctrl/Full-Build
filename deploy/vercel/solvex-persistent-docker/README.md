# SOLVEX persistent Docker runtime on Vercel Sandbox

This runtime is a named, persistent Vercel Sandbox in the existing `full-build`
Vercel project. It is separate from the disposable guest-job sandbox.

## Provisioned instance

- Name: `solvex-persistent-docker-engine`
- Region: `iad1`
- Image: Vercel managed universal image, pinned by Vercel to its resolved SHA-256
- Architecture: `amd64`
- Resources: 2 vCPU / 4 GiB RAM
- Persistent snapshots: enabled; three most recent snapshots retained
- Snapshot expiry: Vercel default (7 days)
- Session timeout: 45 minutes
- Network policy after provisioning: `deny-all`
- Docker Engine: Ubuntu `docker.io` package, version 29.1.3
- Docker storage driver: `vfs`
- Docker data root: `/var/lib/docker`
- Docker API: local Unix socket only (`/var/run/docker.sock)); no TCP listener

## Lifecycle

Vercel snapshots the sandbox filesystem when a session stops. The Docker
installation, Docker data root, and pulled image layers survive in the snapshot.
Running processes do not survive. Therefore, after each resume, start the daemon:

```bash
sudo /usr/local/bin/solvex-docker-start
```

The provisioned instance currently has that bootstrap script installed. The
repository copy is `start-dockerd.sh`; deploy it to
`/usr/local/bin/solvex-docker-start` when rebuilding the sandbox from scratch.

After startup, run the offline smoke test:

```bash
sudo bash deploy/vercel/solvex-persistent-docker/verify-docker.sh
```

The verified image is pinned to
`hello-world@sha256:8c1bdbe92e92a6c632bd8ece95b3547a40c7607df1e44fd91f649a030a4abdd1`.
The smoke test uses `--network none`.

## Security boundary

- The sandbox is a Firecracker microVM; Docker runs inside that VM.
- The Docker API is not exposed over TCP and must not be exposed publicly.
- The sandbox egress policy is `deny-all` after package/image provisioning.
- Guest containers must be launched with the SOLVEX isolation policy: digest-pinned
  image, `--network=none`, read-only root filesystem, no capabilities,
  `no-new-privileges`, non-root UID, PID/memory/CPU/output/time limits, and cleanup.
- Never pass production credentials into untrusted guest containers.
- SOLVEX authorization, tenant isolation, independent verification, receipt signing,
  and marketplace admission remain outside this sandbox.

## Important lifecycle limitation

This is a **persistent Docker environment**, not an always-running remote Docker
endpoint. Snapshot persistence preserves files and image layers; it does not keep
`dockerd` or containers alive while the sandbox is stopped. The daemon must be
restarted after resume. The current sandbox timeout is 45 minutes, after which
Vercel stops the session and snapshots its filesystem.

The existing `services/guest-test-runner.ts` still expects a dedicated remote
Docker endpoint with mutual TLS and a pinned engine identity. This Vercel-local
Docker runtime has not been wired into that production dispatch path. Keep
`SOLVEX_GUEST_EXECUTION_ENABLED` disabled until a Vercel Sandbox SDK dispatch
adapter is implemented and tested end-to-end, including tenant authorization,
artifact persistence, signed receipts, and independent verification.
