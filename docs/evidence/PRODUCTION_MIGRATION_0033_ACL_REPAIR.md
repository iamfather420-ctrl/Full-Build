# Production Migration 0033 — Guest Runner Control-Role ACL Repair

**Status:** APPLIED AND POSTFLIGHT-VERIFIED on production Neon.
**Do not re-apply** unless a regression is proven by fresh privilege dumps.
**Do not** set `SOLVEX_GUEST_EXECUTION_ENABLED=true` as part of this record.

## Identity

| Field | Value |
|-------|--------|
| Repository | `iamfather420-ctrl/Full-Build` |
| Main commit (migration present) | `b8d9d92ed7669b063927f8d648b5f2e9a21a2b15` |
| PR | #548 — `fix(db): close guest runner verifier/control ACL leak` |
| Migration path | `packages/db/migrations/0033_repair_guest_runner_control_role_acl.sql` |
| Git blob SHA | `a64919b5b9b055576b42be4b2d4ebe4aee6d77d3` |
| Content SHA-256 | `939e2de0e755906dff3790fce74453638909029fc99b2993b5d2b9b6976e101d` |

## Production target

| Field | Value |
|-------|--------|
| Neon project | `soft-grass-12820689` |
| Branch | `br-super-bonus-aytupyu5` |
| Database | `neondb` |

## Apply record

| Field | Value |
|-------|--------|
| Applied / postflight verified (UTC) | `2026-12-30T12:10:23.705457` |
| Actor | Production ops (authorized apply of merged 0033) |
| Role memberships changed | No |
| Guest execution enabled | No |
| Application env changed | No |

## Preflight summary (operator-confirmed)

- Roles present: `solvex_enterprise_verifier`, `solvex_enterprise_verifier_control`, `solvex_enterprise_dispatch_control`, `solvex_enterprise_runtime`, `solvex_enterprise_worker`.
- Tables present: `solvex_enterprise.guest_test_sessions`, `solvex_enterprise.guest_test_runs`.
- Control roles retained direct SELECT/INSERT/UPDATE/DELETE on both guest tables (the leak 0033 was written to close).
- Runtime and worker grants present and required to be preserved.
- No authoritative migration ledger table discovered in catalog search.

## Postflight summary (operator-confirmed)

| Check | Result |
|-------|--------|
| Effective control-role table privileges | 42 checks, **zero** exposed |
| Effective control-role column privileges | 384 checks, **zero** exposed |
| Direct control-role table ACL entries | **zero** |
| Direct control-role column ACL entries | **zero** |
| Runtime grants preserved | Yes |
| Worker grants preserved | Yes |
| Worker DELETE on `guest_test_runs` | **false** |

## What 0033 does (source behavior)

- `REVOKE ALL` table privileges on both guest tables from the three control roles.
- Revokes residual column privileges for those roles.
- Fail-closed if tables or roles are missing.
- Fail-closed if **effective** privileges remain (including inheritance via `has_table_privilege` / `has_column_privilege`).
- Does **not** alter role memberships.
- Does **not** modify runtime/worker grants.

## Migration ledger note

Enterprise migrations under `packages/db/migrations/` are applied operationally. No `schema_migrations` (or equivalent) ledger was found on production at the time of this repair. This document is the durable provenance record for 0033 until a formal ledger is introduced.

## Regression guard

Subsequent migrations and privilege changes must not re-grant table or column privileges on `guest_test_sessions` / `guest_test_runs` to:

- `solvex_enterprise_verifier`
- `solvex_enterprise_verifier_control`
- `solvex_enterprise_dispatch_control`

Disposable verification continues to enforce the boundary via `scripts/verify_enterprise_migrations.sql` (`$guest_runner_control_acl$`).

## Related baselines

- `packages/db/migrations/0014_guest_runner_least_privilege.sql` — runtime/worker least privilege
- `packages/db/migrations/0032_reassert_worker_least_privilege.sql` — worker reassert
- `scripts/verify_enterprise_migrations.sql` — disposable ACL contract

## Explicit non-goals

- Guest runner host activation
- `SOLVEX_GUEST_EXECUTION_ENABLED=true`
- Marketplace publication changes
- Render env changes for guest execution
