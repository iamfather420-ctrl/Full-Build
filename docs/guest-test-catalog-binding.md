# Guest-test catalog artifact binding

## Purpose

A storefront product is not executable merely because it is active or listed. Guest preview requires a separate server-side binding from the product UUID to one exact private artifact, its source tenant, SHA-256 digest, artifact format, and runtime policy digest.

## Table

`solvex_enterprise.guest_test_catalog_bindings` stores:
- storefront product UUID (foreign key, one binding per product);
- source tenant and private artifact object key;
- immutable artifact SHA-256;
- explicit artifact format (`quickjs-function-body-v1`);
- runtime policy SHA-256;
- approval state (`pending`, `approved`, `rejected`, `revoked`);
- approval actor/time and revocation time;
- maximum guest runs.

The migration creates no catalog rows and approves no products.

## Access boundary

- RLS is enabled and forced.
- The enterprise runtime has SELECT only, and its policy exposes only approved, non-revoked bindings.
- The runtime can read only `id`, `sku`, `name`, and `is_active` from `storefront.products`.
- The runtime and worker cannot insert, update, or delete catalog bindings.
- Approval remains an owner-controlled database operation; the guest browser cannot select an artifact digest or object key.
- The worker does not need catalog access. Kinetic resolves the product ID to the approved binding before it issues a signed run dispatch.

## Development-branch validation

Applied additively to Neon branch `guest-isolation-dev-20261212`:
- table and index creation succeeded;
- RLS ENABLE and FORCE verified;
- approved test binding was visible to `solvex_enterprise_runtime`;
- runtime INSERT, UPDATE, and DELETE privileges were false;
- runtime could read the active-product flag but not product price;
- a pending test binding was invisible to the runtime;
- temporary test rows were deleted.

Production has not been changed by this migration. No product is currently approved for QuickJS guest execution. Do not add bindings until the artifact is confirmed to be a QuickJS function-body artifact, its private object key and digest are verified, and its independent proof/approval requirements are satisfied.


## Neon Function execution runtime (development only)

A Node.js 24 Neon Function named `guestpreviewrun` is deployed on development branch `guest-isolation-dev-20261212`. It loads the QuickJS WASM bundle from an immutable Git commit and verifies SHA-256 for both the JavaScript bundle and WASM binary before importing. The bundle's health endpoint was invoked successfully from GitHub Actions; QuickJS WASM initialized and returned the expected self-test result.

The function currently has:
- 2 GiB configured memory;
- QuickJS WASM 0.32.0;
- one active guest run per function instance;
- Ed25519 dispatch validation, 120-second token lifetime, and nonce replay protection in code;
- private artifact retrieval and approved catalog re-check in code;
- tenant-bound RLS claim/receipt updates in code.

**Execution remains disabled.** The function has no guest dispatch public keys, least-privilege worker database URL, or read-only artifact-store credentials configured. No guest test was run, no artifact was loaded, and no product was approved. The deployed function health check reports `executionEnabled: false`; POST `/execute` returns 503.

The runtime bootstrap downloads only pinned, hash-verified code assets from the public repository. This is a development bootstrap, not the final production artifact-delivery path. Production must pin and deliver the bundle through the approved deployment pipeline and configure secrets only after review.


## One-time dispatch consumption

Migration `0016_guest_dispatch_nonce_api.sql` adds `solvex_guest_api.guest_dispatch_nonces` and the `consume_guest_dispatch_nonce` RPC. The RPC accepts only a Neon Auth anonymous JWT, derives the guest tenant from its signed `sub`, requires the supplied tenant to match, constrains the nonce expiry to the JWT expiry and 120 seconds, and inserts a globally unique SHA-256 nonce hash. Direct anonymous INSERT/UPDATE/DELETE are not granted. The RPC is executable only by the Data API `anonymous` role.

Development-branch tests verified:
- the guest can consume a nonce for its own derived tenant;
- the same nonce cannot be consumed twice (`dispatch_nonce_replayed`);
- a different guest subject sees zero rows for the first guest's nonce;
- temporary test rows were deleted.

The Neon QuickJS Function now uses this RPC with the original short-lived guest JWT. It receives the artifact bytes only from Kinetic over the signed server-to-server request, checks the signed SHA-256 digest, and does not hold database or object-storage credentials. Kinetic remains responsible for resolving the approved catalog binding, creating the guest run, fetching the private artifact, signing the dispatch, and persisting the final receipt. Execution remains disabled.
