# SolveX B2B enterprise operations and recovery runbook

**Status:** operational procedure draft; not an executed recovery drill.  
**Scope:** enterprise intake, persistence, worker dispatch, isolated execution, artifacts, independent verification, and customer evidence.  
**Out of scope:** Daisy services, model training, marketplace publication, payments, and customer production deployment.

## 1. Service roles and trust boundaries

| Role | Allowed responsibility | Must not receive |
|---|---|---|
| Enterprise API/control plane | OIDC session validation, tenant membership, human review, job authorization, artifact metadata, dispatch issuance | Worker sandbox process access |
| Worker agent | Consume one signed, short-lived job dispatch; fetch tenant-bound input; request isolated execution; submit bounded receipts | Database owner/migration credential, verifier private key, customer secrets |
| Isolation executor | Execute one job inside a disposable hardened microVM/sandbox; enforce no-network, no-secret, CPU, memory, process, disk, and wall-clock limits | Enterprise DB credentials, unrelated tenant artifacts |
| Independent verifier | Independently fetch exact immutable artifacts and evidence; run its own verification; sign one verdict | Worker signing key, worker mutable state, authority to publish/deploy |
| Artifact store | Private immutable object storage with tenant namespace and content digest | Public-read access or anonymous listing |
| Operations | Monitor, pause dispatch, rotate/revoke credentials, restore and reconcile | Authority to approve customer solutions or publish marketplace offers |

A worker, verifier, or API process is not authorized to grant the other roles' capabilities. The legacy `src/solutions/SolutionPipeline.ts` is prohibited for enterprise jobs until it is replaced with tenant-explicit, side-effect-free execution.

## 2. Fail-closed operating states

- **READY:** every required dependency has current live evidence, no open incident, and authorization is valid.
- **DEGRADED:** non-critical telemetry or optional read paths are impaired; dispatch remains paused unless the incident commander documents a safe exception.
- **BLOCKED:** database, object storage, issuer, executor, verifier, policy digest, tenant context, or evidence integrity cannot be confirmed. Do not dispatch or release customer evidence.
- **RECOVERY_REQUIRED:** a key compromise, cross-tenant exposure, integrity mismatch, unreconciled restore, or unexplained state transition is suspected. Revoke credentials, stop dispatch, preserve evidence, and require a new review before reopening.

No HTTP 200 health response may be interpreted as proof of worker readiness, independent verification, or customer-evidence release.

## 3. Dispatch pause and containment

1. Declare an incident ID and incident commander; record UTC start time and affected service/tenant scope.
2. Pause the worker poller/dispatcher using the deployment platform's approved service control. If this cannot be confirmed, revoke the active dispatch issuer key and treat all outstanding dispatches as invalid.
3. Do not delete jobs, nonce rows, logs, object versions, or failed evidence while preserving the incident record.
4. Revoke the affected worker identity and signing key ID. Rotate API, worker-control, verifier, and object-store credentials independently.
5. Block customer evidence delivery until artifact digests, tenant ownership, and independent verifier trust are re-established.
6. Preserve a read-only snapshot of relevant DB rows, object metadata, deployment identifiers, image digests, and audit logs. Never export secret values into the incident report.
7. Resume only after root cause, key rotation, tenant-isolation tests, replay tests, and independent authorization are recorded.

## 4. Database backup and restore drill

This procedure is **not complete** until a real drill is executed against a disposable recovery target and the evidence record below is filled.

1. Identify the exact production Neon project/branch and runtime role. Confirm that it is not a Daisy or development branch.
2. Capture the provider-supported backup/PITR restore point and record its identifier and UTC timestamp. Verify that the restore point predates the proposed schema change.
3. Restore into a new isolated branch. Never restore over the source branch as a test.
4. Run the checked-in migration verifier against the restored disposable branch using the documented disposable-only guard. Confirm migrations 0006–0008 and any later approved migration are consistent.
5. Verify forced RLS, tenant policies, foreign keys, indexes, and role grants. Test two tenants with the actual non-superuser runtime principals, including attempted cross-tenant reads and writes.
6. Reconcile object-store inventory with artifact metadata. Re-fetch each test artifact and recompute SHA-256; missing or mismatched objects keep the system BLOCKED.
7. Exercise application readback after process restart. Confirm queued/running jobs are not silently replayed and expired dispatch nonces cannot be reused.
8. Record restore duration, data-loss window, failed checks, operator, and reviewer. RPO/RTO remain **UNSET** until business owners approve targets and the drill measures them.
9. Delete the disposable restore branch only after evidence is reviewed and retained; do not delete production or source backups.

## 5. Object storage integrity and recovery

- Buckets must be private, with public access and anonymous listing disabled.
- Credentials are scoped to the minimum bucket and object operations; no credentials are mounted into the sandbox or verifier unless required for that service's exact task.
- Object keys use tenant-derived namespaces and job identifiers; clients never submit arbitrary bucket names.
- Upload and retrieval must enforce the configured size cap, allowlisted content types, HTTPS, request timeouts, and SHA-256 equality.
- Do not overwrite an immutable artifact key. A changed artifact receives a new key and digest and requires a new verification.
- On storage outage, stop dispatch and evidence release. Do not fall back to local ephemeral disk or mark a write successful before object storage confirms it.
- Retention, legal hold, deletion, versioning, and encryption-at-rest policies must be approved and tested before customer data is accepted.

## 6. Worker and verifier recovery

- Worker leases must be bounded and unique; a retry uses a new dispatch nonce and is idempotently tied to the same tenant/job/source digest.
- On worker crash, preserve its last accepted receipt. Reconcile the job and stage sequence from persisted state before issuing a new dispatch.
- Never resume from an ambiguous stage or synthesize missing receipts. Move the job to BLOCKED pending explicit reconciliation.
- Verifier outage or key uncertainty blocks the job. Do not substitute the worker's own result or a main API process for independent verification.
- A verifier rejection is terminal for the current artifact digest. Any revision creates a new artifact digest and a new verification attempt under an explicit authorized workflow.

## 7. Monitoring and alert requirements

Before production, wire and test alerts for:
- API authentication failures, tenant-membership revocations, and abnormal authorization denials;
- queue depth and oldest queued job age;
- running jobs beyond their lease or execution deadline;
- worker dispatch signature failures, nonce replay, and key-ID changes;
- sandbox policy/image digest mismatch, resource-limit termination, and executor unavailability;
- artifact PUT/GET failures, digest mismatches, unexpected object size, and tenant-prefix violations;
- verifier backlog, rejected attestations, signature failures, and worker/verifier identity collisions;
- database connection failures, migration drift, RLS denials, and backup/restore failures;
- customer evidence endpoint requests rejected by missing gates.

Logs must use correlation IDs and pseudonymous tenant references. Never log bearer tokens, private keys, raw source, customer secrets, internal reasoning, or full artifact contents.

## 8. Incident severity and escalation

| Severity | Trigger | Immediate action |
|---|---|---|
| SEV-1 | Cross-tenant exposure, key compromise, forged verification, unauthorized execution/publication | Pause all dispatch and evidence delivery; revoke keys; preserve forensic evidence; notify designated security owner |
| SEV-2 | Artifact integrity mismatch, RLS regression, verifier compromise/outage, unreconciled restore | Block affected jobs/tenants; stop new dispatch; initiate recovery procedure |
| SEV-3 | Non-security service degradation, queue delay, non-critical telemetry outage | Record incident; apply safe retry/backoff; keep affected capabilities BLOCKED |
| SEV-4 | Documentation or reporting defect without execution impact | Track corrective action; do not alter evidence retroactively |

Named on-call owner, escalation contacts, customer notification deadlines, and contractual SLA are **not yet assigned or approved**. Do not invent them.

## 9. Required drill evidence record

For each drill, store a signed, immutable record containing:
- incident/drill ID, date/time, operator and independent reviewer;
- exact service, deployment, DB branch, migration, worker image, verifier image, and policy digests;
- backup/restore point identifier and source/target branch identifiers;
- measured restore time and observed data-loss window;
- RLS/two-tenant test outputs and artifact SHA-256 reconciliation;
- worker replay/crash/retry/cancellation outcomes;
- customer evidence withholding/release authorization result;
- unresolved findings, remediation owner, and approval to resume.

**No drill record means no recovery claim. No measured RPO/RTO means no RPO/RTO commitment.**
