# MMTAI persistence evidence — local PostgreSQL 16

**Date:** 2026-12-27  
**Engine:** PostgreSQL 16.16 (Ubuntu) — disposable local cluster  
**Database:** `solvex_test`  
**Migrations applied:** packages/db/migrations chain via `scripts/verify_enterprise_migrations.sql` through 0029; 0030 applied with `neondb_owner` → `postgres` substitution for local-only.

## Tables present (24)
Including: `mmti_track_jobs`, `daisy_learning_bubbles`, `problem_supporting_documents`, `guest_test_runs`, `solution_jobs`, …

## Real SQL results

### RLS policies on mmti_track_jobs
- `mmti_track_jobs_tenant_isolation` → runtime: `tenant_id = current_setting('app.tenant_id')`
- `mmti_customer_dispatch_worker` → worker: `track = 'CUSTOMER_EXECUTION' AND tenant_id <> 'daisy-system'`

### Insert + tenant isolation
```
INSERT … tenant-a CUSTOMER_EXECUTION job-1 → QUEUED
tenant-b SELECT count → 0
tenant-a SELECT count → 1
```

### Partition boundary
```
INSERT daisy-system + CUSTOMER_EXECUTION
→ ERROR: violates check constraint "mmti_track_tenant_boundary"
```

### Worker claim → complete
```
UPDATE … status=RUNNING lease_owner=worker-1 attempt_count=1
UPDATE … status=SUCCEEDED result={"ok":true} lease cleared
```

### Idempotency
```
INSERT duplicate (tenant-a, CUSTOMER_EXECUTION, job-1)
→ ERROR: duplicate key value violates unique constraint "mmti_track_jobs_idempotency"
```

### Recursive memory isolation
```
INSERT daisy-system RECURSIVE_MEMORY mem-1 → QUEUED
Worker SELECT RECURSIVE_MEMORY count → 0
Worker SELECT CUSTOMER_EXECUTION count → 1
```

## Notes
- No GitHub Actions used.
- Local 0030 used `postgres` instead of `neondb_owner` (Neon-only role).
- This is disposable local evidence, not production Neon.
