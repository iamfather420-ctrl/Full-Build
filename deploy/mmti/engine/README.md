# Dedicated SOLVEX MMTAI Docker engine

Canonical name: **MMTAI** (Modular Multi-Track Autonomous Infrastructure). Directory and unit names that still contain `mmti` are compatibility paths. They are not a different system and they are not spelled MTAI.

This is the host-level Docker engine for the two MMTAI tracks. It is not a Render web service, and it is not started by `deploy/mmti/compose.yaml`. The SOLVEX machine owns this daemon; Compose clients connect to its private TLS endpoint.

The engine listens only on a private `tcp://<address>:2376` endpoint with mutual TLS. `dockerd` loads `solvex-mmti-authz`. The guest-runner certificate can create, start, kill, inspect, and remove only named isolated sandbox containers from the digest-pinned sandbox allowlist. It cannot administer images, volumes, networks, exec, Daisy containers, the Daisy memory volume, or the host Docker socket. Any other TLS identity is denied.

The Android artifact builder is a separate Docker authorization lane, not an expansion of the guest-runner grant. Configure `SOLVEX_ENGINE_ANDROID_BUILDER_CERT_CN` to the exact dedicated client-certificate CN and `SOLVEX_ENGINE_ANDROID_BUILDER_IMAGE_ALLOWLIST` to the exact locally loaded immutable Android builder image ID (`sha256:<64 hex>`). The guest-runner certificate cannot create or control `solvex-android-builder-*` containers, and the Android-builder certificate cannot control `solvex-sandbox-*` containers. Android admission is limited to an 8 GiB memory ceiling, 4 CPU ceiling, 256 PIDs, no network, read-only root, non-root UID/GID 65534, no added capabilities, no host mounts, `/tmp` noexec, and one bounded executable `/workspace` tmpfs of at most 4 GiB. An empty Android image allowlist denies the lane.

## Machine boot integration

The engine is installed as a first-class SOLVEX machine service, not as a separately managed Render web service.

1. Provision the host's Docker Engine (`dockerd`) and Node.js runtime.
2. Provision the private TLS files at `/certs/ca.pem`, `/certs/server-cert.pem`, and `/certs/server-key.pem`. The server key must be mode `0600` or `0400`.
3. Create the root-owned `/etc/solvex/mmti-engine.env` with mode `0600` or `0640`, containing:
   - `SOLVEX_DOCKER_BIND`: private address on port 2376, such as `10.8.0.4:2376` or `[fd00:1:2::8]:2376`
   - `SOLVEX_ENGINE_SANDBOX_IMAGE_ALLOWLIST`: comma-separated immutable `repository@sha256:<64 hex>` references
   - Optional `SOLVEX_ENGINE_RUNNER_CERT_CN`, default `solvex-guest-runner`
   - Optional `SOLVEX_ENGINE_ANDROID_BUILDER_CERT_CN`, default `solvex-android-builder`
   - Optional `SOLVEX_ENGINE_ANDROID_BUILDER_IMAGE_ALLOWLIST`, comma-separated exact local `sha256:<64 hex>` Android builder image IDs; leave empty to keep Android builder admission disabled
4. From the checked-out Full-Build repository, run as root:
   `sudo sh deploy/mmti/engine/install-on-host.sh`

The installer validates the host prerequisites, private bind, root-owned configuration, TLS files, and sandbox allowlist; installs the daemon authorization plugin and systemd unit; then runs `systemctl enable` and starts the service. The unit is bound to `multi-user.target`, so the engine starts automatically on every machine boot. It uses a separate data root, runtime directory, PID file, and Unix socket under `/var/lib/solvex-mmti-engine` and `/run/solvex-mmti-engine`; it does not take over the machine's ordinary Docker socket or data root.

If any required configuration or certificate is absent, the installer exits without enabling the service. If the daemon fails its startup validation, systemd keeps it failed/restarting and the guest-runner remains fail-closed. The installer does not generate certificates, invent an engine identity, enable customer execution, or alter Render billing.

## Operator inputs

Do not commit TLS keys, certificates, endpoint values, allowlists, or credentials. The installer expects these files and values to be provisioned on the SOLVEX machine, not stored in Git.

`SOLVEX_GUEST_DOCKER_ENGINE_ID` is the engine ID returned by `docker --host unix:///run/solvex-mmti-engine/docker.sock info` after the daemon starts. Set that exact value on the guest runner; do not guess it.

## Runtime verification and activation

After the service is active:

1. Verify the daemon endpoint is the dedicated engine and record its actual engine ID.
2. Preload the immutable sandbox image through the trusted operator socket; the guest-runner identity cannot pull images.
3. Verify the guest-runner certificate can perform only the allowed sandbox lifecycle operations.
4. Prove that the guest-runner certificate cannot inspect or mount `daisy-mmti-memory-data`, inspect Daisy containers, administer networks/images, or access the operator socket.
5. Verify positive execution, replay rejection, cross-tenant rejection, and signed receipt verification.
6. Confirm the Daisy memory volume survives container replacement and engine restart; create and restore an encrypted backup.
7. Configure the exact engine ID and mTLS client material in the guest runner.

Keep `SOLVEX_GUEST_EXECUTION_ENABLED=false` until every live check passes. Installing and booting the engine does not itself authorize customer execution.
