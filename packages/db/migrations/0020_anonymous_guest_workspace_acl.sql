-- Tighten the anonymous workspace session ACL after inherited schema defaults.
-- The runtime can read and create opaque sessions, and update only usage counters.
-- It cannot delete, truncate, or rewrite token/tenant/session identity fields.
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.guest_workspace_sessions FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.guest_workspace_sessions FROM solvex_enterprise_runtime;
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.guest_workspace_sessions FROM solvex_enterprise_dispatch_control;
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.guest_workspace_sessions FROM solvex_enterprise_worker;
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.guest_workspace_sessions FROM solvex_enterprise_verifier;
REVOKE ALL PRIVILEGES ON TABLE solvex_enterprise.guest_workspace_sessions FROM solvex_enterprise_verifier_control;

GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
GRANT SELECT, INSERT ON TABLE solvex_enterprise.guest_workspace_sessions TO solvex_enterprise_runtime;
GRANT UPDATE (submission_count, last_seen_at)
  ON TABLE solvex_enterprise.guest_workspace_sessions TO solvex_enterprise_runtime;
