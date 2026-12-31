# Marketplace persistence diagnostics

Canonical marketplace persistence requires
`packages/db/migrations/0035_marketplace_canonical_lifecycle.sql`.
The migration is additive, is never applied automatically, and requires explicit
owner authorization.

It creates:

- `solvex_enterprise.marketplace_canonical_products`
- `solvex_enterprise.marketplace_canonical_product_versions`
- `solvex_enterprise.marketplace_lifecycle_events`
- `solvex_enterprise.marketplace_learning_records`
- `solvex_enterprise.read_canonical_published_marketplace_catalog()`
- `solvex_enterprise.read_canonical_marketplace_product(text)`

The public catalog keeps its existing `persistence` value:
`READY` or `MARKETPLACE_PERSISTENCE_MIGRATION_PENDING`.
The additional public `persistenceDiagnostic` field distinguishes missing
PostgreSQL schema objects, invalid row-level security configuration, missing
runtime privileges, and database query failures. It does not expose connection
strings or database errors.

For an authorized database inspection, run
`scripts/inspect_marketplace_persistence_readonly.sql` as
`solvex_enterprise_runtime`. The transaction is read-only and queries only
PostgreSQL catalog metadata.

Do not apply the migration until the owner has reviewed its prerequisites
(`solvex_enterprise` schema and the `neondb_owner` and
`solvex_enterprise_runtime` roles) and explicitly authorized the change.
Public catalog responses alone cannot independently inspect the database.
