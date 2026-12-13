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

A Node.js 24 Neon Function named `guestpreviewrun` is deployed on development branch `guest-isolation-dev-20261212`. It loads the QuickJS WASM bundle from an immutable Git commit and verifies SHA-256 for both the JavaScript bundle and WASM binary before importing. GitHub Actions invoked the deployed function successfully; QuickJS WASM initialized and returned the expected self-test result. The deployed runtime reports 2 GiB memory.

The function:
- accepts requests only from the server-to-server path (browser Origin headers are rejected);
- verifies an Ed25519-signed dispatch with a maximum 120-second lifetime;
- checks tenant, session, run, product, artifact digest, artifact format, and runtime-policy claims;
- receives artifact bytes only from Kinetic, checks the signed SHA-256 digest, and never returns source;
- calls the Neon Auth Data API `consume_guest_dispatch_nonce` RPC with the original guest JWT; the RPC derives the guest tenant from the signed JWT subject and enforces one-time nonce use;
- executes a fresh QuickJS WASM context with no Node/browser host APIs, imports, async results, or external side effects;
- returns a preview receipt marked `independentVerification: NOT_PERFORMED`, with purchase and release authorization false.

The function has its public dispatch verification key, issuer/audience, policy digest, and development Data API URL configured. It has no database or object-storage credentials; Kinetic remains responsible for approved catalog lookup, private artifact retrieval, guest session/run creation, and durable enterprise receipt storage.

**Execution remains disabled.** The deployed function health check reports `executionEnabled: false`; POST `/execute` returns 503. No guest JIT execution has occurred and no product has been approved.

The runtime bootstrap downloads only pinned, hash-verified code assets from the public repository. This is a development bootstrap, not the final production artifact-delivery path. Production must pin and deliver the bundle through the approved deployment pipeline.


## One-time dispatch consumption

Migration `0016_guest_dispatch_nonce_api.sql` adds `solvex_guest_api.guest_dispatch_nonces` and the `consume_guest_dispatch_nonce` RPC. The RPC accepts only a Neon Auth anonymous JWT, derives the guest tenant from its signed `sub`, requires the supplied tenant to match, constrains the nonce expiry to the JWT expiry and 120 seconds, and inserts a globally unique SHA-256 nonce hash. Direct anonymous INSERT/UPDATE/DELETE are not granted. The RPC is executable only by the Data API `anonymous` role.

Development-branch tests verified:
- the guest can consume a nonce for its own derived tenant;
- the same nonce cannot be consumed twice (`dispatch_nonce_replayed`);
- a different guest subject sees zero rows for the first guest's nonce;
- temporary test rows were deleted.

The Neon QuickJS Function now uses this RPC with the original short-lived guest JWT. It receives the artifact bytes only from Kinetic over the signed server-to-server request, checks the signed SHA-256 digest, and does not hold database or object-storage credentials. Kinetic remains responsible for resolving the approved catalog binding, creating the guest run, fetching the private artifact, signing the dispatch, and persisting the final receipt. Execution remains disabled.


## Kinetic control-plane routes

The Kinetic branch now includes `POST /kinetic/guest-preview/sessions` and `POST /kinetic/guest-preview/sessions/:sessionId/runs`. The routes accept only the product UUID or test input; they derive the guest tenant from the Neon Auth Data API visitor receipt, resolve the approved catalog binding server-side, create tenant-scoped session/run rows, fetch the private artifact in Kinetic, sign the 120-second Ed25519 dispatch, call the Neon QuickJS Function, and persist the receipt. The browser never supplies a tenant ID, artifact digest, object key, or dispatch token.

Route tests cover guest visitor validation, 64 KiB test-input bounds, and the disabled-by-default 503 boundary. The route code is not yet deployed or enabled. It requires the production catalog migration, a production Neon Auth/Data API setup, and Kinetic signing-key/function URL configuration before any guest session can be created.


## Runtime integration boundary — 2026-12-13

There are two separate runtime implementations in this repository; they must not be treated as interchangeable:

- The development-only Neon Function `guestpreviewrun` is a standalone QuickJS WASM runtime proof. Its GitHub workflow verifies the function health endpoint and confirms `/execute` returns 503 while disabled. The current Kinetic guest-preview route does **not** call this Neon Function.
- The current Kinetic guest-preview route uses `createGuestRunnerDispatchToken` and requires `SOLVEX_GUEST_RUNNER_URL`. It probes the private runner's `/healthz` endpoint and accepts it only when the remote Docker Engine, pinned sandbox image, and real isolated execution self-test all pass. It then sends the signed dispatch to the private runner's `/execute` endpoint. The runner implementation is `services/guest-test-runner.ts`, built by `Dockerfile.guest-test-runner`, and executes `Dockerfile.guest-sandbox`.

The production-style remote Docker runner remains unprovisioned: its dedicated Docker Engine, mutual-TLS certificates, read-only artifact credentials, preloaded immutable sandbox image digest, and Kinetic signing configuration are not present in Render. No Render guest-runner service exists. The Kinetic guest execution feature must remain disabled. The Neon QuickJS Function's successful development health/disabled checks do not substitute for the remote Docker runner's live execution verification.

No product is eligible for guest testing until a real private artifact exists, its digest and tenant-scoped object key are bound to the product, and the owner-controlled catalog approval is recorded.
