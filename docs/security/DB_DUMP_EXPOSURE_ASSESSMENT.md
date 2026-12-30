# Database dump exposure assessment

**Date:** 2026-12-30  
**Scope:** Code-only assessment of tables and columns the production Neon database can hold, based on repository migrations, schema grants, ORM/query code, and auth adapters.  
**Not in scope:** Downloading or inspecting the six existing Actions artifacts, printing secret values, rotating credentials, or changing Neon/Render settings.

This assessment identifies **types** of sensitive material. It does not include values, row contents, or connection strings.

## Assessment limits

- Production dumps were not downloaded. Presence of a table in production is inferred from migrations and runtime SQL, not from a live catalog dump.
- Neon Auth managed tables in `neon_auth` are referenced by code. Neon may persist additional credential and session columns that this repository does not declare.
- `migrations/005_daisy_first_party_auth.sql` is marked not automatically applied. Those tables are listed because the first-party auth adapter reads and writes them when present.
- Extracted `attached_assets` Drizzle schemas are historical client extracts, not the Full-Build production migration path. They are noted separately.
- Nonprofit applications currently live in process memory, not PostgreSQL.

A dump of this database is confidential even when individual credential columns are hashed. Tenant problem text, emails, session records, and signing material are sufficient to harm customers and impersonate services.

## Credential, secret, and token material

| Table | Column(s) | Material type | Storage form |
|---|---|---|---|
| `solvex_private.auth_secrets` | `secret_name`, `secret_value` | Tenant-claim HMAC signing secret | **Plaintext** in the database |
| `solvex_auth_private.auth_secrets` | `secret_name`, `secret_value` | Tenant-claim HMAC signing secret | **Plaintext** in the database |
| `public.auth_sessions` | `sid`, `sess`, `expire` | API session identifier and session payload | **Plaintext** session id and JSON session body |
| `solvex_auth.auth_sessions` | `sid`, `sess`, `expire` | Neon-auth-backed API session identifier and payload | **Plaintext** session id and JSON session body |
| `daisy_auth_accounts` | `password_hash` | Account password verifier | **Hashed** (scrypt; adapter stores encoded hash) |
| `daisy_auth_accounts` | `normalized_email` | Login identifier / personal data | **Plaintext** |
| `daisy_auth_sessions` | `token_hash` | Session bearer verifier | **Hashed** (SHA-256) |
| `daisy_auth_one_time_tokens` | `token_hash` | Email-verify / password-reset token verifier | **Hashed** (SHA-256) |
| `daisy_auth_rate_limits` | `key_hash` | Rate-limit key | **Hashed** |
| `solvex_enterprise.guest_workspace_sessions` | `token_sha256` | Guest workspace session verifier | **Hashed** (SHA-256) |
| `solvex_enterprise.guest_test_sessions` | `token_hash`, `grant_token_sha256` | Guest test session / grant verifiers | **Hashed** |
| `solvex_enterprise.guest_test_grants` | `token_sha256` | Customer test grant verifier | **Hashed** (SHA-256) |
| `solvex_enterprise.business_nodes` | `invite_token_hash` | Node enrollment invite verifier | **Hashed** (SHA-256) |
| `solvex_enterprise.business_nodes` | `public_key_pem`, `public_key_sha256` | Node public identity | **Plaintext public key** (not a private key) |
| `agate.agate_node_identities` | `wrapped_key_iv`, `wrapped_key_tag`, `wrapped_key_ciphertext` | Wrapped node signing/MAC key | **Encrypted/wrapped** at rest; wrapping key is outside this table |
| `agate.agate_node_nonces` | `nonce` | Replay nonce | **Plaintext** nonce value |
| `public.daisy_consensus_nonces` | `nonce` | Consensus replay nonce | **Plaintext** nonce value |
| `solvex_enterprise.worker_dispatch_nonces` | `nonce_sha256` | Worker dispatch replay verifier | **Hashed** |
| `solvex_enterprise.verifier_attestation_nonces` | `nonce_sha256` | Verifier attestation replay verifier | **Hashed** |
| `solvex_guest_api.guest_dispatch_nonces` | `nonce_hash` | Guest dispatch replay verifier | **Hashed** |
| `solvex_enterprise.guest_test_runs` | `dispatch_nonce_sha256` | Guest run dispatch verifier | **Hashed** |
| `solvex_enterprise.solution_job_verifications` | `signature_base64`, `signed_payload`, `key_id` | Verifier attestation signature material | Signature and signed payload **plaintext**; private signing key is not stored in this table |
| `solvex_enterprise.business_node_messages` | `signature` | Node message signature | **Plaintext** signature |
| `neon_auth.user` (referenced) | `id`, `email`, `name`, `emailVerified`, `banned` | Auth identity | Email/name **plaintext**. Neon Auth may also store password hashes and provider tokens in undeclared managed columns |
| `neon_auth.session` / related Neon Auth tables (possible, not declared here) | session tokens, refresh material | Auth secrets | Treat as **present until a catalog inventory proves otherwise**; code uses Neon Auth as the identity source |

No repository migration stores a Neon connection string, Render API key, GitHub token, PayPal secret, or age private key in a table. Those credentials live in GitHub/Render secret stores. A dump still exposes database-resident signing secrets and session records.

## Personal and tenant data

| Table | Column(s) | Material type | Storage form |
|---|---|---|---|
| `public.users` | `id`, `tenant_id`, `email`, `display_name`, `role`, `status`, `oidc_subject` | Account identity | **Plaintext** |
| `public.tenants` | `id`, `name`, `tier`, `isolated_storage_key`, `status` | Tenant identity and storage key label | **Plaintext** |
| `public.tenant_memberships` | `user_id`, `tenant_id`, `role_id`, `status` | Membership / authorization | **Plaintext** |
| `public.roles` | `tenant_id`, `name`, `permissions_json` | Role grants | **Plaintext** |
| `neon_auth.user` | `email`, `name` | Personal identity | **Plaintext** |
| `neon_auth.member` | `userId`, `organizationId`, `role` | Tenant membership | **Plaintext** identifiers |
| `neon_auth.organization` | `id` | Tenant identifier | **Plaintext** |
| `solvex_enterprise.public_business_inquiries` | `contact_name`, `contact_email`, `message` | Personal contact data | **Plaintext** |
| `solvex_enterprise.public_inquiry_rate_limits` | `email_fingerprint` | Email fingerprint | **Hashed** (MD5 in current migration) |
| `solvex_enterprise.business_nodes` | `assigned_email`, `device_id`, `device_label` | Contact and device identity | **Plaintext** |
| `agate.agate_node_identities` | `company_name`, `tenant_id`, `node_id` | Business identity | **Plaintext** |
| `solvex_enterprise.problem_submissions` | `tenant_id`, `submitted_by`, `title`, `description`, `constraints`, `expected_outcome` | Tenant problem content | **Plaintext** |
| `solvex_enterprise.problem_attachments` | `file_name`, `content` | Tenant uploaded files | **Plaintext bytes** |
| `solvex_enterprise.problem_supporting_documents` | `original_filename`, storage keys, hashes | Tenant document metadata | **Plaintext** metadata; file bytes live in object storage keyed from this table |
| `solvex_enterprise.problem_reviews` | `reviewed_by`, `notes` | Review notes | **Plaintext** |
| `solvex_enterprise.solution_jobs` | `tenant_id`, `created_by`, `worker_id` | Tenant job identity | **Plaintext** |
| `solvex_enterprise.solution_job_reviews` | `reviewed_by`, `notes` | Review notes | **Plaintext** |
| `solvex_enterprise.solution_job_stage_evidence` | `customer_evidence`, `reason` | Tenant evidence payloads | **Plaintext JSON** |
| `solvex_enterprise.solution_job_proposals` | `proposal` | Tenant solution drafts | **Plaintext JSON** |
| `solvex_enterprise.solution_job_artifacts` | `object_key`, `storage_profile` | Artifact location | **Plaintext** keys |
| `solvex_enterprise.solution_job_software_artifacts` | `manifest`, `object_key` | Generated software metadata | **Plaintext** |
| `solvex_enterprise.solution_job_jit_candidates` | candidate source/object fields | Tenant candidate software | Treat stored source/metadata as **plaintext** tenant IP |
| `solvex_enterprise.guest_test_runs` | `receipt` | Execution receipt | **Plaintext JSON** |
| `solvex_enterprise.solution_job_customer_test_receipts` | `receipt` | Customer test receipt | **Plaintext JSON** |
| `solvex_enterprise.mmti_track_jobs` | `payload`, `result` | Tenant/system job payloads | **Plaintext JSON** |
| `solvex_enterprise.daisy_learning_bubbles` | `content`, `context`, `history` | Tenant learning content | **Plaintext** |
| `solvex_enterprise.daisy_memory_indexes` | `index_payload` | Daisy-system derived memory | **Plaintext JSON** |
| `solvex_enterprise.marketplace_listing_candidates` | `title`, `description`, `tenant_id` | Tenant product drafts | **Plaintext** |
| `solvex_enterprise.marketplace_canonical_products` | `record_json`, `tenant_id` | Tenant product records | **Plaintext JSON** |
| `solvex_enterprise.marketplace_canonical_product_versions` | `artifact_bytes`, `provenance` | Tenant artifact bytes | **Plaintext bytes** |
| `solvex_enterprise.marketplace_lifecycle_events` | `payload` | Tenant lifecycle events | **Plaintext JSON** |
| `solvex_enterprise.irs_first_revenue_ledger` | `tenant_id`, `payload`, amounts | Financial/tenant ledger | **Plaintext** |
| `solvex_enterprise.irs_first_remittance_queue` | amounts, destination | Financial operations | **Plaintext** |
| `solvex_enterprise.irs_first_period_true_ups` | tax amounts, `recorded_by` | Financial operations | **Plaintext** |
| `solvex_enterprise.irs_first_banking_capital_ledger` | `payload` | Financial operations | **Plaintext** |
| `solvex_enterprise.software_purchase_entitlements` | `purchase_id`, `verified_by` | Purchase identity | **Plaintext** |
| `public.daisy_consensus_certificates` | `certificate_json` | Signed consent certificates | **Plaintext JSON** |
| `public.daisy_events` | `detail` | Daisy orchestration detail, if the draft table exists | **Plaintext** |

Other `public` application tables granted to the runtime role (`problems`, `solutions`, `orders`, `payments`, `audit_events`, and related registry tables) can hold tenant or commercial records in **plaintext**. Their full column lists are not declared in the numbered enterprise migrations; treat them as tenant-sensitive until a catalog inventory is recorded.

## What a dump does **not** by itself prove

- Hashed tokens and password hashes are not reversible by inspection, but they enable offline guessing and session-correlation attacks.
- Wrapped AGATE keys still require the wrapping key. Rotate node identities if wrapping-key exposure is suspected.
- neon_auth managed credential columns were not enumerated from a live catalog in this assessment.

## Rotation and invalidation plan

Do **not** rotate production credentials, invalidate sessions, or change Neon/Render settings without explicit owner approval. This plan is preparatory only.

| Credential type | Affected service | Replacement | Dependencies | Verification |
|---|---|---|---|---|
| Neon database role password / `NEON_DATABASE_URL` | Neon PostgreSQL, Render Kinetic, GitHub Actions backup/CI secrets | New Neon role password; update GitHub and Render secrets | Application boot, CI isolation URLs must stay distinct from production | App `/healthz` succeeds; old URL fails authentication; no secret printed |
| `solvex_private.auth_secrets.SOLVEX_AUTH_SECRET` | OIDC signed tenant claims | New HMAC secret written through an owner-approved SQL change | All outstanding signed tenant tokens become invalid | New login issues a token; old token is rejected; secret value is not logged |
| `solvex_auth_private.auth_secrets.SOLVEX_AUTH_SECRET` | Neon Auth tenant-claim issuer | New HMAC secret | Same as above for the Neon Auth path | Same verification on the Neon Auth issuer path |
| `public.auth_sessions` / `solvex_auth.auth_sessions` rows | Browser/API sessions | Delete or expire all session rows after secret rotation | Users must sign in again | Authenticated routes return 401 for old `sid` cookies |
| Neon Auth sessions and refresh tokens | Neon Auth / customer login | Revoke sessions in the Neon Auth console | Customer re-authentication | Old Neon Auth session cannot call tenant APIs |
| Daisy first-party password hashes | Daisy first-party auth, if those tables exist | Force password reset; hashes rotate on reset | Email delivery secrets (`AUTH_EMAIL_API_KEY`) | Old password fails; reset token is single-use |
| Daisy first-party session token hashes | Daisy first-party sessions | Revoke all `daisy_auth_sessions` | Active Daisy sessions | Old bearer token is rejected |
| Daisy one-time email/reset tokens | Daisy first-party auth | Consume/expire outstanding tokens | Email delivery | Reused token fails |
| Guest workspace session hashes | Pre-purchase guest workspace | Revoke active guest sessions | Guest problem submission | Old guest token fails |
| Guest test session/grant token hashes | Guest testing | Revoke active grants and sessions | Guest runner | Old grant token fails |
| Business-node invite token hashes | Five-node enrollment | Clear outstanding invite hashes and re-issue invites | Node enrollment email | Old invite URL fails |
| AGATE wrapped node keys | AGATE node identity | Re-provision node identities and wrapping keys | Node devices | Old node MAC fails; new node authenticates |
| Worker/verifier/guest dispatch nonces | Replay protection | Nonces expire; rotate dispatch signing secrets held outside the DB | Worker and verifier dispatch | Replayed dispatch is rejected |
| Verifier signing keys (private keys are **not** in these tables) | Independent verifier | If dump exposure is treated as a broader incident, rotate verifier keys held off-database | Marketplace verification | New attestations verify; old key id is retired |
| `public.users.email` / inquiry emails | Customer contact | No rotation; treat as personal-data exposure | Privacy notice / owner decision | Access logs reviewed; no values copied into tickets |
| Render/GitHub/PayPal/OIDC client secrets | External services | Rotate only if those stores, not just the DB dump, are in scope | Deploy and payment gates | Provider dashboards show new credentials; payments remain disabled |

## Owner decisions still required

1. Whether to rotate `NEON_DATABASE_URL` and database-resident HMAC secrets after public access is closed.
2. Whether to invalidate all active sessions.
3. Whether Neon Auth managed credential tables need a console-side session revoke.
4. Confirmation that existing `solvex-neon-backup-*` artifacts remain until a replacement backup passes a real isolated restore.
