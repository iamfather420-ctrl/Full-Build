# MMTI shared Docker Engine: customer and recursive-memory tracks

## Decision

Use one dedicated Docker Engine in the existing infrastructure, coordinated by Daisy AI OS through the MMTI (Modular Multi-Track Autonomous Thinking) admission layer. The engine is shared infrastructure, not shared authority or shared data.

Two independent tracks run on it:

- **Customer execution:** the existing Full-Build guest runner. Only Kinetic may dispatch signed, one-time, tenant-bound jobs. The runner connects to the dedicated daemon over mutual TLS and checks the pinned engine ID and sandbox image.
- **Daisy recursive memory:** Daisy AI OS and its memory workers. Learning Bubble files are persisted under `DAISY_LEARNING_BUBBLE_DIR`, mounted from the named Docker volume `daisy-mmti-memory-data`.

## Persistence model

Docker containers are replaceable processes. The durable memory is the named volume, not the container writable layer and not the Docker image.

- Volume: `daisy-mmti-memory-data`
- Container mount: `/var/lib/daisy-memory`
- Learning Bubble path: `/var/lib/daisy-memory/learning-bubbles`
- Environment: `DAISY_LEARNING_BUBBLE_DIR=/var/lib/daisy-memory/learning-bubbles`

The existing capture implementation already writes versioned, content-hashed Learning Bubbles and refuses to persist when this path is not an absolute configured path. Captures remain `UNREVIEWED`, license status `UNKNOWN`, and training-ineligible until independent review and explicit rights checks. Do not convert captured experience into verified training data automatically.

The named volume must be included in scheduled encrypted backups and tested restores. A Docker volume is persistent across ordinary container replacement, but it is not a backup and does not protect against loss of the underlying engine host or its storage.

## MMTI lane separation

| Control | Customer execution | Recursive memory |
|---|---|---|
| Queue | Guest-runner dispatch queue | Daisy memory queue |
| Data scope | Tenant-bound customer artifacts | Daisy system memory only |
| Identity | Signed Kinetic dispatch + customer tenant | Daisy system identity |
| Storage | Existing tenant-scoped artifact store | Dedicated named volume |
| Docker authority | Guest runner only, over mTLS | No Docker socket/API grant |
| Network | Private runner-to-control-plane paths | Internal Daisy network only |
| Resource budget | 70% CPU / 4 GiB memory ceiling | 25% CPU / 2 GiB memory ceiling |
| Admission | Existing guest-runner grants and policy | Daisy capture and memory policy |

The coordinator uses round-robin admission and independent concurrency/queue ceilings. A busy customer track cannot consume Daisy's reserved memory capacity, and memory work cannot consume the customer track's reserved capacity. The coordinator is an admission boundary, not an execution authorization: customer dispatch still requires the existing signed grant and receipt contract.

## Deployment

Use `deploy/mmti/compose.yaml` with a Docker context pointing at the already-approved dedicated engine. The compose deployment does not create a host, provision a paid service, or expose Docker's API publicly.

Required operator-provided environment values are intentionally not committed:
- `DOCKER_HOST` and `SOLVEX_GUEST_DOCKER_ENGINE_ID`
- `DOCKER_CERTS_DIR` containing the runner's CA, client certificate, and private key
- guest runner's existing least-privilege database URL, dispatch keys, receipt key, immutable sandbox image and policy digest
- `DAISY_OS_API_TOKEN`

Do not put the guest-runner Docker client certificates in the Daisy AI OS container. Daisy's application shell does not receive Docker daemon authority. The runner is the only workload with the Docker mTLS client certificate.

Before enabling customer execution:
1. Verify the daemon endpoint is the dedicated engine and its engine ID matches.
2. Confirm the immutable sandbox image is preloaded and the real sandbox self-test passes.
3. Verify positive execution, replay rejection, cross-tenant rejection, and signed receipt verification.
4. Confirm the memory volume survives container replacement and an engine restart.
5. Create and restore an encrypted backup of the memory volume.
6. Verify customer workloads cannot read Daisy's volume and Daisy cannot read customer artifacts.
7. Keep `SOLVEX_GUEST_EXECUTION_ENABLED=false` until the existing production readiness contract is met.

## Current limits

This PR supplies the MMTI admission primitive, deployment composition, and persistent-volume wiring. It does not create a Docker host or attach a new Render resource. Existing Render private services cannot host a nested Docker daemon; deploy this composition only to the already-designated in-infrastructure engine. Until that endpoint and its mTLS identity are actually present, the guest runner remains blocked and memory durability remains configured-but-unattested.
