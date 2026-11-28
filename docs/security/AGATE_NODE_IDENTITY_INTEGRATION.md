# AGATE node identity integration in Full-Build

## Scope
- One AGATE identity per tenant/business and computer node (for example NODE-01).
- A fresh 256-bit random HMAC key is generated for each provisioned node.
- The raw node secret is returned once to the provisioning caller; it is not stored in the database or logged.
- The database stores an AES-256-GCM-wrapped node key in the dedicated `agate` schema, isolated from the existing application tables. The wrapping key is supplied at runtime as `SOLVEX_NODE_KEY_ENCRYPTION_KEY` (32 random bytes encoded as 64 hexadecimal characters).
- Every 380-byte header begins with `AGATE`, binds company, node, solution, key ID, timestamp and nonce, and carries an HMAC-SHA-256 authenticator.
- Verification authenticates the header, checks tenant/company/node/solution binding and freshness, and atomically inserts the nonce. A duplicate nonce fails closed.
- Tenant RLS is forced on both new tables.

## Required rollout
1. Apply `packages/db/migrations/0004_agate_node_identity.sql` manually to the existing Neon branch after reviewing the SQL. No new database or paid resource is required.
2. Configure `SOLVEX_NODE_KEY_ENCRYPTION_KEY` in the server's secret manager. It must be stable, unique to the deployment, backed up securely, and never committed to Git.
3. Wire the service into the authenticated enterprise provisioning endpoint. That endpoint must obtain an authoritative license/entitlement decision and pass `entitlementAuthorized: true` only after verification. Do not let a client set this boolean.
4. Deliver the one-time node secret through an authenticated, encrypted enrollment flow. The client must protect it in an OS keystore/HSM; never place it in logs, browser storage, source control, or customer-visible Crystal Clear Box evidence.
5. Use `verifyAndConsume` at the receiving execution boundary before authorizing node work. Do not rely on header validation alone.
6. Use `revokeNode` to revoke a computer identity immediately when a device is retired, lost, or compromised.
8. Add key rotation, nonce-retention policy, backup/restore tests, and multi-instance integration tests before production authorization.

## Important boundaries
- The per-node HMAC key authenticates the node identity and header integrity. It does not encrypt the software payload or prove that a client machine is uncompromised.
- Crystal Clear Box remains responsible for projecting only allowlisted, verified customer evidence. Proprietary source, weights, paradox logic, credentials and internal traces must remain outside that projection.
- The existing 27-second AGATE heartbeat remains a separate liveness signal, not an identity credential.
- The legacy 380-byte RSA/Base64 gatekeeper packet format is not silently changed by this integration. A versioned sender/receiver migration is still required before replacing that wire protocol.
- The migration and module are committed, but have not yet been applied to Neon or exercised against a live database. Do not report production enrollment or replay protection as operational until those checks pass.
