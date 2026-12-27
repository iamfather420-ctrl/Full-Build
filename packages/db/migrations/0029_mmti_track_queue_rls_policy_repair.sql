-- Repair the permissive-policy OR bypass on the dual-track queue.
-- Migration 0026 created both policies FOR ALL TO PUBLIC. PostgreSQL combines
-- permissive policies with OR, so the tenant predicate could independently
-- authorize the worker to read RECURSIVE_MEMORY rows when it set app.tenant_id.
-- Keep the runtime tenant-scoped and grant the worker only CUSTOMER_EXECUTION.
DROP POLICY IF EXISTS mmti_track_jobs_tenant_isolation
  ON solvex_enterprise.mmti_track_jobs;
CREATE POLICY mmti_track_jobs_tenant_isolation
  ON solvex_enterprise.mmti_track_jobs
  FOR ALL TO solvex_enterprise_runtime
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS mmti_customer_dispatch_worker
  ON solvex_enterprise.mmti_track_jobs;
CREATE POLICY mmti_customer_dispatch_worker
  ON solvex_enterprise.mmti_track_jobs
  FOR ALL TO solvex_enterprise_worker
  USING (track = 'CUSTOMER_EXECUTION' AND tenant_id <> 'daisy-system')
  WITH CHECK (track = 'CUSTOMER_EXECUTION' AND tenant_id <> 'daisy-system');
