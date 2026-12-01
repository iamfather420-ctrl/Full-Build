# Worker-to-verifier evidence retrieval integration

## Implemented

`src/enterprise/verifier-execution.ts` connects the existing tenant-bound verifier evidence query, private S3-compatible artifact read adapter, independent SHA-256 verifier and receipt validation.

The production adapter:
1. Loads the persisted evidence bundle through `getEnterpriseEvidenceBundleForVerifier`, which uses the verifier control-plane database credential.
2. Retrieves the original source bytes using the tenant-scoped object key and expected artifact digest.
3. Checks byte length and artifact/source digest binding.
4. Maps the 21 persisted receipts into the strict receipt schema.
5. Independently recomputes the receipt-bundle digest and source digest.
6. Requires distinct worker/verifier identities and distinct immutable worker/verifier image digests.
7. Returns only `INTEGRITY_VALID_REVIEW_REQUIRED` or `BLOCKED`.

No worker-supplied aggregate digest is trusted. Artifact retrieval failures, cross-tenant key rejection, metadata mismatch, malformed receipts, and tampering all fail closed.

## Operational boundary

The production adapter requires `SOLVEX_ENTERPRISE_VERIFIER_ID` and `SOLVEX_ENTERPRISE_VERIFIER_PROFILE`, the existing dedicated verifier control database credential, and the existing private artifact-store read credentials. These must be separately scoped from worker credentials. This source integration is not a deployed verifier service and does not issue a signed attestation. It does not semantically re-execute the 21 domain stages. A valid integrity result remains human-review-required.

## Validation

`src/enterprise/verifier-execution.test.ts` covers real source-byte hashing through a tenant-scoped storage adapter, artifact read failure, source digest/size mismatch, identity/image separation, missing/reordered/failed receipts, and receipt tampering.
