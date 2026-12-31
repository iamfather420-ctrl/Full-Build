# AGATE node identity integration in Full-Build

## Scope
- One AGATE identity per tenant/business and computer node (for example NODE-01).
- A fresh 256-bit random HMAC key is generated for each provisioned node.
- The raw node secret is returned once to the provisioning caller; it is not stored in the database or logged.
- The database stores an AES-256-GCM-wrapped node key in the dedicated `agate` schema, isolated from the existing application tables. The wrapping key is supplied at runtime as `SOLVEX_NODE_KEY_ENCRYPTION_KEY` (32 random bytes encoded as 64 hexadecimal characters).
- Every 380-byte header begins with `AGATE`, binds company, one node, solution, key ID, timestamp and nonce, and carries an HMAC-SHA-256 authenticator. It is one fresh, short-lived authentication header per node/request—not a static license certificate or a container for the entire node list. The durable purchase entitlement is the company + solution + purchased node count; each purchased node is separately provisioned and authenticated.
- Verification authenticates the header, checks tenant/company/node/solution binding and freshness, and atomically inserts the nonce. A duplicate nonce fails closed.
- Tenant RLS is forced on both new tables.

## Deployment record — 2026-11-28
- Migration `0004` is applied to the existing Neon project `plain-lake-48931656`, production branch `br-noisy-surf-axrdle48`, database `neondb`.
- The `agate` schema contains `agate_node_identities` and `agate_node_nonces`; both tables have forced row-level security and tenant policies.
- Neon role `solvex_agate_runtime` was created with read/write access scoped to the `agate` schema. Its credential is not stored in this repository or exposed in this document.
- A rollback-only live SQL test using that role inserted a row for tenant A, observed it for tenant A, observed zero rows for tenant B, and confirmed the role does not bypass RLS. The test transaction was rolled back; no test identity was retained.

## Remaining rollout
1. Configure `SOLVEX_AGATE_DATABASE_URL` using the scoped runtime role and `SOLVEX_NODE_KEY_ENCRYPTION_KEY` (32 random bytes encoded as 64 hexadecimal characters) in the selected server's secret manager. Both must remain out of Git and logs.
2. Implement and connect an authoritative license/entitlement verifier. `provisionNode` now refuses to provision when that verifier is absent; a caller-supplied boolean is not accepted. The current Neon production schema does not contain the `public.licenses` table, so entitlement lookup cannot be truthfully claimed as connected.
3. Mount the AGATE verifier at the authenticated enterprise ingress/execution boundary. The current database and service module are not yet wired into an HTTP route or the 21-stage solution pipeline.
4. Deliver the one-time node secret through an authenticated, encrypted enrollment flow. The client must protect it in an OS keystore/HSM; never place it in logs, browser storage, source control, or customer-visible Crystal Clear Box evidence.
5. Use `verifyAndConsume` before authorizing node work and `revokeNode` when a device is retired, lost, or compromised.
6. Add key rotation, nonce-retention policy, backup/restore tests, multi-instance integration tests, and an actual CI execution of the AGATE unit suite before production authorization.

## Important boundaries
- The per-node HMAC key authenticates the node identity and header integrity. It does not encrypt the software payload or prove that a client machine is uncompromised.
- Crystal Clear Box remains responsible for projecting only allowlisted, verified customer evidence. Proprietary source, weights, paradox logic, credentials and internal traces must remain outside that projection.
- The existing 27-second AGATE heartbeat remains a separate liveness signal, not an identity credential.
- The legacy 380-byte RSA/Base64 gatekeeper packet format is not silently changed by this integration. A versioned sender/receiver migration is still required before replacing that wire protocol.
- Database-level tenant isolation and nonce-table persistence were exercised on the live production branch. The application has not yet been connected to the database, no node has been enrolled, and no live application request has demonstrated AGATE replay rejection. Do not report enterprise node authentication as operational.
