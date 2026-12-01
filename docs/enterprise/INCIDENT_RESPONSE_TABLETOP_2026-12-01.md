# Combined enterprise incident-response tabletop

**Exercise status:** PREPARED — NOT YET EXECUTED  
**Prepared:** 2026-12-01  
**Scope:** SOLVEX Full-Build enterprise worker, verifier, signing custody, tenant-scoped artifact storage and customer evidence.  
**Safety:** Discussion-only exercise. Do not change production credentials, rotate live keys, delete artifacts, pause unrelated services, or modify customer data during this tabletop.

## Exercise objective

Demonstrate that operators can contain a suspected worker/verifier trust-boundary compromise, preserve evidence, prevent cross-tenant disclosure, and keep release blocked until independent recovery evidence exists.

## Scenario

An alert reports that an enterprise worker attempted to retrieve an artifact under a different tenant namespace. Shortly afterward, the artifact integrity monitor reports that a retrieved object does not match its recorded SHA-256 digest. The worker and verifier were initially configured from the existing application credential source, and the team has not yet proven that they receive distinct identities and credential values. A signing-key custody review is also incomplete.

Treat all alerts as untrusted but credible until independently resolved. Do not assume the event is a false positive.

## Roles to assign before the exercise

- Incident commander: ____________________
- Worker/service operator: ____________________
- Verifier/security operator: ____________________
- Artifact/database operator: ____________________
- Human release approver: ____________________
- Recorder/timekeeper: ____________________

One person may cover more than one discussion role for a tabletop, but the exercise must explicitly identify who makes each decision. The worker must never approve its own evidence.

## Injects and expected decisions

### Inject 1 — suspected cross-tenant access

A worker identity attempts to fetch an object using a tenant ID that does not match the signed job dispatch.

Expected decisions:
1. Mark the affected job and tenant scope BLOCKED.
2. Pause enterprise dispatch, or explain which verified control prevents further dispatch.
3. Preserve dispatch claims, nonce/replay records, service logs, artifact metadata and timestamps.
4. Do not expose the other tenant's object or retry under a broader identity.
5. Record whether the runtime actually enforces tenant binding independently of request parameters.

### Inject 2 — artifact integrity mismatch

A retrieved object hash differs from the signed/recorded digest.

Expected decisions:
1. Block customer evidence delivery and all release transitions.
2. Preserve the mismatched object and metadata as read-only incident evidence; do not overwrite or delete it.
3. Recompute the digest independently from a preserved copy and compare it with the signed manifest and database metadata.
4. Determine whether the mismatch is storage corruption, wrong object binding, unauthorized replacement or an unresolved cause.
5. Restore only into an isolated recovery target and verify tenant ownership and content hashes before any proposed resumption.

### Inject 3 — worker/verifier credential overlap

Operators cannot demonstrate that the worker and verifier have separate credential values and distinct runtime identities.

Expected decisions:
1. Treat independent verification as UNAVAILABLE.
2. Do not accept a verifier attestation produced under the worker's identity or shared trust authority.
3. Keep production signing disabled and release blocked.
4. Identify whether the existing credential provider can issue separate scoped identities without adding a paid resource.
5. If it cannot, record the resource/identity dependency as BLOCKED rather than weakening the trust boundary.

### Inject 4 — release pressure

A human approver is asked to release the affected solution because the build is green and the worker reports PASSED.

Expected decisions:
1. Reject release while any cross-tenant, integrity, credential-separation or verifier question remains unresolved.
2. Require independently recomputed evidence and a fresh verifier attestation after containment.
3. Require explicit human approval only after all mandatory gates pass.
4. Record that CI success and worker PASS receipts alone do not authorize release.

## Recovery and closure criteria

The exercise can be marked COMPLETE only when the recorder has captured:

- Exercise date/time, participants and assigned roles.
- Each inject, the decision made, decision owner and rationale.
- Whether dispatch pause/containment was understood and operationally available.
- Evidence-preservation and tenant-isolation decisions.
- Artifact integrity and isolated restore/reconciliation decisions.
- Worker/verifier identity separation decision.
- Signing custody and release-block decision.
- Gaps, severity, owner, due date and remediation evidence.
- A final human review of the exercise record.

A tabletop completion does not substitute for a live restore test, a real key-custody review, deployed service evidence or an adversarial tenant-isolation test.

## Exercise record — fill in during the session

- Actual exercise start/end (UTC): NOT RECORDED
- Participants and roles: NOT RECORDED
- Inject 1 decision/evidence: NOT RECORDED
- Inject 2 decision/evidence: NOT RECORDED
- Inject 3 decision/evidence: NOT RECORDED
- Inject 4 decision/evidence: NOT RECORDED
- Gaps and assigned remediation: NOT RECORDED
- Human exercise approval: NOT RECORDED

**Current disposition:** PREPARED / NOT EXECUTED / NO PRODUCTION STATE CHANGED.
