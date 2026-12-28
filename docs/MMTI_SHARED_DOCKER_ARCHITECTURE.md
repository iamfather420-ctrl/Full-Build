# MMTAI shared Docker Engine: customer and recursive-memory tracks

## Decision

Use one dedicated Docker Engine in the existing infrastructure, coordinated through the MMTAI (Modular Multi-Track Autonomous Thinking) admission layer. The engine is shared infrastructure, not shared authority or shared data.

Two independent tracks run on it:

- **Customer execution:** the existing Full-Build guest runner. Only Kinetic may dispatch signed, one-time, tenant-bound jobs. The runner connects to the dedicated daemon over mutual TLS and checks the pinned engine ID and sandbox image.
- **Daisy recursive memory:** Daisy AI OS and its memory workers. Learning Bubble files are persisted under `DAISY_LEARNING_BUBBLE_DIR`, mounted from the named Docker volume `daisy-mmti-memory-data`.

## Persistence model

Docker containers are replaceable processes. The durable memory is the named volume, not the container writable layer and not the Docker image.

- Volume: `daisy-mmti-memory-data`
- Container mount: `/var/lib/daisy-memory`
- Learning Bubble path: `/var/lib/daisy-memory/learning-bubbles`
- Environment: `DAISY_LEARNING_BUBBLE_DIR=/var/lib/daisy-memory/learning-bubbles`

The existing capture implementation writes versioned, content-hashed Learning Bubbles and refuses to persist when this path is not an absolute configured path. Daisy's reasoning cycle now retrieves matching prior bubbles from the same hashed Daisy tenant partition and supplies them to the local model as explicitly untrusted context; it does not retrieve customer partitions or elevate memory to proof. Captures remain `UNREVIEWED`, license status `UNKNOWN`, and training-ineligible until independent review and explicit rights checks. Do not convert captured experience into verified training data automatically.

The named volume must be included in scheduled encrypted backups and tested restores. A Docker volume is persistent across ordinary container replacement, but it is not a backup and does not protect against loss of the underlying engine host or its storage.

## MMTI lane separation

| Control | Customer execution | Recursive memory |
|---|---|---|
| Queue | Guest-runner dispatch queue | Daisy memory queue |
| Data scope | Tenant-bound customer artifacts | Daisy system memory only |
| Identity | Signed Kinetic dispatch + customer tenant | Daisy system identity |
| Storage | Existing tenant-scoped artifact store | Dedicated named volume |
| Docker authority | Guest-runner mTLS for execution; separate Android-builder mTLS for APK artifact builds | No Docker socket/API grant |
| Network | Private runner-to-control-plane paths | Internal Daisy network only |
| Resource budget | 70% CPU / 4 GiB memory ceiling | 25% CPU / 2 GiB memory ceiling |
| Admission | Existing guest-runner grants and policy | Daisy capture and memory policy |

The coordinator still provides an in-process admission primitive and status view. Separately, the Neon queue is now wired to two process-level consumers: customer jobs go through the existing signed guest-runner contract, and Daisy-system memory jobs go through the Daisy-only memory index worker. Round-robin admission and independent concurrency/queue ceilings in the coordinator remain local admission controls, not distributed scheduling guarantees. The coordinator and queue are not execution authorization.

## Deployment

Use `deploy/mmti/compose.yaml` with a Docker context pointing at the dedicated engine started from `deploy/mmti/engine`. The compose file does not start `dockerd`, create a host, or expose Docker's API. Fly is not the engine target. Render web and private services are not the engine target either: they cannot host this privileged daemon.

The engine entrypoint binds mutual TLS on a private `:2376` address and loads the `solvex-mmti-authz` plugin. The guest-runner certificate is limited to isolated `solvex-sandbox-<uuid>` lifecycle operations against its own digest allowlist. The Android builder uses a distinct client-certificate CN, image allowlist, and `solvex-android-builder-<uuid>` container namespace; its policy is separately bounded to 8 GiB memory, 4 CPUs, 256 PIDs, no network, read-only root, and a single executable `/workspace` tmpfs capped at 4 GiB. Neither identity can control the other lane. Other TLS identities are denied. The operator Unix socket is not a workload credential and must not be mounted into Daisy, the guest runner, or the Android builder.

Required operator-provided environment values are intentionally not committed:
- `DOCKER_HOST` and `SOLVEX_GUEST_DOCKER_ENGINE_ID`
- `DOCKER_CERTS_DIR` containing the runner's CA, client certificate, and private key
- guest runner's existing least-privilege database URL, dispatch keys, receipt key, immutable sandbox image and policy digest
- `DAISY_OS_API_TOKEN`

Do not put the guest-runner Docker client certificates in the Daisy AI OS container. Daisy's application shell does not receive Docker daemon authority. The runner is the only workload with the Docker mTLS client certificate. **mTLS authenticates the runner but does not by itself constrain Docker API permissions.** `deploy/mmti/engine` is that missing daemon authorization boundary. It still has to be installed on the dedicated host and shown, against the live daemon, to deny Daisy volume and container administration before both tracks share the engine.

Before enabling customer execution:
1. Verify the daemon endpoint is the dedicated engine and its engine ID matches.
2. Confirm the immutable sandbox image is preloaded and the real sandbox self-test passes.
3. Verify positive execution, replay rejection, cross-tenant rejection, and signed receipt verification.
4. Install and test Docker daemon authorization for the runner certificate identity; prove it cannot inspect or mount Daisy's memory volume or administer Daisy's container.
5. Confirm the memory volume survives container replacement and an engine restart.
6. Create and restore an encrypted backup of the memory volume.
7. Verify customer workloads cannot read Daisy's volume and Daisy cannot read customer artifacts.
8. Keep `SOLVEX_GUEST_EXECUTION_ENABLED=false` until the existing production readiness contract is met.

## Android artifact-build lane

The Motorola Android APK build is a post-pipeline artifact operation. It consumes the pinned source manifest and a completed, already-reviewed 21-stage job; it does not rerun the 21-stage pipeline, execute the APK, install it on a device, or authorize marketplace release.

The worker must use the Android-specific Docker client settings (`SOLVEX_ANDROID_DOCKER_HOST`, `SOLVEX_ANDROID_DOCKER_TLS_VERIFY`, `SOLVEX_ANDROID_DOCKER_CERT_PATH`) and a dedicated mTLS certificate. The MMTAI host must set `SOLVEX_ENGINE_ANDROID_BUILDER_CERT_CN` and an exact `SOLVEX_ENGINE_ANDROID_BUILDER_IMAGE_ALLOWLIST` entry for the local immutable image ID. The general guest-runner certificate and allowlist are not reused. Missing image, allowlist, certificate, or live engine access keeps the build blocked.

The Android policy permits Docker attach only to the named container in the authenticated lane; it does not permit arbitrary container attach, host mounts, devices, networks, image pulls, exec, or Daisy resource access. The generated APK remains a private candidate until separate verification and owner-controlled release gates are satisfied.

## Current limits

This tree supplies both queue consumers, the MMTI admission primitive, deployment composition, persistent-volume wiring, the host-level Docker engine unit in `deploy/mmti/engine`, and a Neon-backed durable queue with tenant-scoped atomic leases, idempotent enqueue, bounded retries, and separate customer/Daisy-system partitions. Customer Stage 4 dispatch is routed through the customer queue worker; Daisy Learning Bubble captures enqueue persistent memory-index rebuild jobs for the Daisy-only worker. These are code-path integrations and local authorization tests, not evidence that a production engine is running. Render still has no dedicated Docker Engine service, and ordinary Render web/private services cannot host this daemon. Do not repurpose Daisy staging or invent a public listener as a substitute. Until the private engine endpoint, each lane's mTLS identity, live authorization allow/deny tests, network route, and backup/restore are proven on the host, guest execution and Android artifact builds remain blocked and memory durability remains configured-but-unattested.


### Durable Daisy memory consumer

The Daisy system track now has a dedicated queue consumer, `services/mmti-memory-worker.ts`. A successful Learning Bubble capture enqueues an idempotent `REBUILD_MEMORY_INDEX` task in the `daisy-system` partition. The worker claims it with a bounded lease, validates the referenced bubble and content hash against the persistent named volume, rebuilds a tenant-bound token index, atomically replaces the index file, and acknowledges or retries the job. Daisy recall uses the index when valid and falls back to the durable bubble store if it is missing or invalid. This is memory indexing and reconciliation; it does not train model weights, elevate verification, or treat memory as proof.

The worker receives no Docker API credentials and is attached only to a Daisy-specific database-egress network. It mounts the Daisy memory volume, while neither the guest runner nor customer dispatcher can mount or reach that volume.


### Durable customer execution consumer

Customer execution enters the `CUSTOMER_EXECUTION` MMTI queue and is routed by an explicit runtime discriminator. Node ESM grant jobs use the Docker runner lane (legacy jobs without a discriminator default to this lane); approved QuickJS artifacts use the internal `QUICKJS_WASM` lane and are claimed only by the dedicated QuickJS worker. The two consumers cannot steal each other's jobs. The control plane retains the authoritative receipt checks. The control plane waits for the result and continues to enforce all existing receipt signature, tenant, session, product, artifact, policy, and release-boundary checks. The dispatcher does not verify receipts or authorize release.

The worker's cross-tenant RLS policy is restricted to `CUSTOMER_EXECUTION`; it cannot select or mutate the `daisy-system` recursive-memory partition. Successful/terminal jobs clear their dispatch payload. The worker has no Docker socket, mTLS certificate mount, Daisy volume mount, or Daisy API access. Only the guest-runner service holds Docker mTLS credentials. The queue is a transport/scheduling boundary, not proof or execution authorization.



### Internal QuickJS customer runtime

The MMTI customer track now has an in-infrastructure QuickJS execution worker, `services/mmti-quickjs-customer-worker.ts`. Approved `quickjs-function-body-v1` catalog artifacts are scheduled through the same durable `CUSTOMER_EXECUTION` queue as the separately isolated Node ESM runner path. The worker retrieves the artifact from the private tenant-prefixed object store, verifies the expected SHA-256 through the storage adapter, enforces the pinned QuickJS policy digest and artifact format, and executes it in a fresh QuickJS WASM context inside a disposable Node worker thread.

This is SOLVEX-owned runtime execution; it does not call a hosted execution API, start a nested Docker daemon, or receive Docker API credentials. The worker is a separate container with a non-root user, read-only root filesystem, dropped Linux capabilities, no-new-privileges, bounded CPU/memory/PIDs, and separate customer database/artifact egress networks. It receives no Daisy memory volume, Daisy private-network membership, guest-runner network membership, Docker mTLS material, or Docker socket. Artifact-store credentials supplied to this worker must be read-only at the object-store policy layer.

The runtime is intentionally format-specific: it accepts only the approved synchronous QuickJS function-body format. Node ESM grants and other software formats remain on their separately verified execution adapters; they are never reinterpreted as QuickJS. Queue completion is only an execution receipt. Independent verification, factual proof, marketplace eligibility, purchase, payment, publication, and release remain separate gates and are not authorized by this worker.

The QuickJS WASM interpreter is not a general-purpose Docker/OS container engine. Its no-host-capability sandbox and interpreter memory/stack/deadline limits are useful for this constrained artifact class, but they do not replace an OS/kernel boundary for arbitrary binaries or native code. The MMTI queue supplies cross-replica admission and durable scheduling for this worker; the interpreter's local worker-thread cap is not treated as a global concurrency guarantee.


The Kinetic API's queue-backed QuickJS dispatch is guarded by `SOLVEX_MMTI_QUICKJS_RUNTIME_ENABLED=true`. It remains disabled by default so existing guest previews keep their current bounded in-process QuickJS path until the MMTI worker image is deployed, its worker DB role and read-only artifact-store credentials are configured, and the worker's startup self-test is observed passing. Enabling the flag without a healthy worker causes dispatch to fail closed rather than silently treating an unclaimed queue job as execution.
### Daisy OS terminal integration and tenant-scoped memory

The SOLVEX Terminal UI now has a first-party bridge to the Daisy OS application shell. The terminal validates the canonical SOLVEX tenant session and forwards its signed tenant token together with the existing DAISY_PROXY_SHARED_SECRET; the browser never receives either service credential. The production Full-Build Express API mounts the existing authenticated DaisyInternalProxyRouter, which verifies the signed tenant token and proxy secret before the DaisyBackendRouter handles GET /api/daisy-internal/os/status and POST /api/daisy-internal/os/ask. The standalone daisy-ai-os/server.mjs has matching contract endpoints for isolated tests, but Render's Dockerfile.render-daisy starts the root server.ts and does not run that standalone server.

Each ask receives a tenant ID derived only from the verified signed SOLVEX tenant claims. UnifiedDaisyAIOS.askForTenant creates a request-scoped Daisy agent and DaisyPersistentMemory reader for that tenant partition. The response sent back to the browser contains the answer and memory status/count only; retrieved memory content, filesystem paths, and internal index records are not returned. Customer memory is never read from the daisy-system partition. Retrieved memory is untrusted context, never evidence or proof. Daisy's tether routing and local inference cannot execute customer software, run SOLVEX nodes, verify a solution, or authorize release.

Customer Learning Bubble capture is disabled unless DAISY_CUSTOMER_MEMORY_PERSISTENCE_ATTESTED=true. The Compose profile sets this only alongside the named daisy-memory-data volume. Without that operator attestation, Daisy can answer using any already available tenant-partitioned context but does not write new customer memory. The current background memory-index worker remains restricted to daisy-system; customer-partition recall falls back to the tenant's own bubble store and does not enqueue a system-memory indexing task.

Daisy OS asks have a separate per-tenant request budget from the existing Daisy chat and canonical problem-submission routes, so malformed OS requests do not consume the unrelated Kinetic submission quota. The OS status endpoint deliberately reports ADMISSION_COORDINATION_ONLY for the in-process MMTI coordinator. It is diagnostic telemetry, not a live-worker health receipt. Customer execution continues through SOLVEX Kinetic's independently authorized CUSTOMER_EXECUTION queue and guest-runner/QuickJS runtime. Daisy has no Docker authority, customer code cannot access Daisy's memory volume, and no Daisy response is an execution or release authorization.
