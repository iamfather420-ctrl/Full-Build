# AGATE node identity integration in Full-Build

## License and identity model

- A verified purchase entitlement binds a tenant to a company name, a SOLVEX solution ID, and an explicit purchased node count (1–999,999).
- Node issuance is atomic: one verified purchase can be claimed once, and the complete node pack is inserted in one database transaction. Each row retains its company and solution binding.
- The new range-returning atomic claim function returns the exact first node number allocated in that transaction, while the legacy boolean function signature remains available for existing callers. The API derives the pack's contiguous node-number range from that receipt instead of re-querying a mutable tenant-wide inventory, avoiding a concurrent-issuance response race.
- Historical verified entitlements whose company/solution columns are NULL remain deliberately unissued. They are not guessed, auto-bound, or silently converted; they require a separately reviewed reconciliation to a known company and solution before they become eligible for node issuance.
- Each provisioned computer node receives a separate 256-bit HMAC key. The raw key is returned once by the authenticated OWNER/ADMIN provisioning endpoint; it is not stored in the database or logged.
- Each node/request uses its own AGATE header. The header is exactly 380 printable ASCII bytes (and therefore 380 characters), begins with `AGATE`, and binds company, node, solution, key ID, timestamp, and nonce using HMAC-SHA-256. It is not a static license certificate and does not contain the entire node list.
- The durable license is the company + solution + purchased node count. The node headers authenticate individual provisioned nodes under that entitlement.
- Node key material is AES-256-GCM wrapped at rest. The identity and nonce tables use forced tenant RLS; application identity operations assume the dedicated `solvex_agate_runtime` NOLOGIN/NOBYPASSRLS role.
- The enterprise runtime can `SET LOCAL ROLE solvex_agate_runtime` explicitly. The membership is `INHERIT FALSE`, `SET TRUE`, `ADMIN FALSE`; it must not implicitly inherit AGATE table privileges or administer the role.
- Provisioning rechecks the authoritative tenant/company/solution/node row before creating an identity. Caller-supplied company or solution values are not accepted by the provisioning route.

## Implemented in the feature branch

- Variable company-bound purchase intake and atomic issuance are implemented in `src/enterprise/business-node-mesh.ts`.
- The trusted purchase-verifier endpoint requires the configured verifier bearer token and evidence SHA-256; it does not process payments.
- The authenticated node inventory reports actual node counts and groups nodes by company + solution.
- Mesh readiness is evaluated within one company/solution group. Node numbering may begin above 1 when a tenant has more than one licensed group; the control node is the first node in that group.
- `POST /nodes/:nodeNumber/agate/provision` resolves the node from the authenticated tenant inventory and provisions only a node with a matching company/solution entitlement.
- AGATE identity storage and replay nonce consumption are implemented in `src/security/AgateNodeIdentity.ts`.

## Deployment and proof status

- PR #585 is open as a draft. Its checks must pass before merge.
- Canonical migrations `0037_agate_node_identity_runtime.sql` and `0038_variable_company_node_entitlements.sql` are not applied to production by this branch.
- Configure `SOLVEX_AGATE_DATABASE_URL`, `SOLVEX_ENTERPRISE_DATABASE_URL`, and `SOLVEX_NODE_KEY_ENCRYPTION_KEY` in the Render secret manager only after the migration and runtime role have been reviewed. The key must be 32 random bytes encoded as 64 hexadecimal characters. Do not put secrets in Git or logs.
- The AGATE identity service has a `verifyAndConsume` method that validates the 380-byte header and atomically rejects nonce replay. It is not yet mounted at the production execution boundary or wired into the 21-stage pipeline. Do not report node authentication as operational until that integration is separately implemented and proven.
- No production migration, secret change, node provisioning, or deployment is performed by this PR.

## Security boundaries

- Capability is not authority, authorization, or execution. A verified purchase authorizes only the purchased node count; it does not authorize software execution, marketplace publication, or payments.
- The HMAC header proves possession of the provisioned node key and integrity of its bound fields. It does not encrypt software payloads or prove a client machine is uncompromised.
- The raw node secret must be stored by the client in an OS keystore/HSM. Never put it in logs, browser storage, source control, or customer-visible evidence.
- The legacy 380-byte RSA/Base64 gatekeeper packet format is not silently changed by this integration. A versioned sender/receiver migration is required before replacing that wire protocol.
- Key rotation, nonce-retention policy, backup/restore tests, multi-instance replay tests, and production execution-boundary integration remain separate rollout requirements.
