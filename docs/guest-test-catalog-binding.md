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
