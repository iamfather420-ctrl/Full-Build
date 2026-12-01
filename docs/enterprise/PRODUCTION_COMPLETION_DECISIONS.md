# SOLVEX Full-Build production completion decisions

Status: decision record; not evidence of deployment or production readiness.

These constraints were selected by the project owner on 2026-12-01 and apply to the Full-Build production-completion work.

## Approved constraints

| Area | Selected decision | Enforced interpretation |
|---|---|---|
| Worker hosting | Existing infrastructure only; no new paid resources | Reuse an already provisioned service/workspace. Do not create a paid resource or accept a plan change without explicit approval. |
| Verifier hosting | Existing infrastructure, independently deployed | Worker and verifier must be separate deployable services/processes, with independent runtime configuration and trust boundaries. |
| Signing keys | Production signing disabled until custody is verified | No production signing private key is provisioned to a worker or application process. Demonstrate custody, access controls, auditability, backup/recovery and rotation before enabling signing. |
| Worker/verifier credentials | Reuse existing app credentials | Existing credential infrastructure may be reused for initial integration. A single shared secret or identical runtime identity cannot establish independent verifier trust; if the selected credentials are literally shared, production dispatch/release remains blocked. |
| GitHub main protection | Required reviews, required status checks and restricted pushes | Apply to `main`. If the connected GitHub integration cannot administer branch protection, record the permission blocker; do not claim protection is enabled or bypass it. |
| Artifact integrity | Signed hashes, tenant-scoped upload/retrieval and restore test | Verify tenant binding, content digest, signature verification, cross-tenant denial, retrieval integrity and successful restore from a recovery copy. Production signing remains disabled until key custody is verified. |
| Incident response | One combined tabletop drill first | Run and retain a dated scenario, participants/roles, decisions, evidence, gaps, owners and remediation outcomes. This is a first tabletop, not proof of a full live-fire exercise. |
| Release authority | Human approval plus independent verifier | Both are required. The verifier must independently recompute evidence and must not trust worker-produced PASS claims. All mandatory safety gates remain binding. |

## Non-negotiable fail-closed conditions

- No production release, customer-facing execution or marketplace publication while the worker is NOT_CONNECTED, any required verifier is unavailable, signing custody is unverified, or required evidence is missing.
- A worker receipt is not an independent verifier attestation.
- A test fixture, mock, synthetic PASS, successful build, green scanner score or queued job is not proof of production execution.
- The verifier must run independently and reject an identity that is the same as the worker identity.
- Reuse of a credential *provider* is acceptable only if it can issue distinct, separately scoped identities/secrets. Reusing the exact same credential value for worker and verifier is not acceptable for production trust.
- Human approval cannot override BLOCKED, FAILED, RECOVERY_REQUIRED, missing evidence, invalid signatures, tenant-isolation failures or failed mandatory gates.
- No additional paid Render/Vercel/Neon resources may be created as part of this work.

## Evidence required to close the work

1. Inventory of existing Render services and plans, with owner-confirmed workspace selection; show no paid resource was added.
2. Worker and verifier service IDs, deployed commit/image digests, health evidence and proof they are independently deployed.
3. Distinct worker/verifier runtime identities and least-privilege access evidence. If the existing app credential arrangement cannot provide separation, record BLOCKED.
4. Signing-key custody and rotation evidence, with production signing disabled until independently reviewed.
5. GitHub `main` branch-protection settings showing required reviews, required checks and restricted pushes.
6. Artifact integrity evidence: signed manifest/hash, tenant-scoped upload and retrieval, cross-tenant denial, and restore test.
7. Completed combined incident-response tabletop record and remediation actions.
8. Post-merge build and required CI evidence, plus independent verifier attestation and human approval for any release.

## Current known blockers at decision time

- The connected GitHub integration returned HTTP 403 for the branch-protection endpoint. Repository metadata reports admin permission, but the integration cannot currently administer or even read that endpoint. Branch protection is therefore UNVERIFIED, not enabled.
- A Render workspace named `My Workspace` is available, but the owner must confirm workspace selection before services are enumerated or changed.
- Existing application credentials have not been proven to provide separate worker and verifier identities.
- Production signing is intentionally disabled pending custody verification.
- Existing executor code is an orchestration boundary, not a deployed worker and not the 21 real stage engines.
