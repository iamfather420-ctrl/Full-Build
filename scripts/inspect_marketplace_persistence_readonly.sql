-- READ ONLY. Required migration: packages/db/migrations/0035_marketplace_canonical_lifecycle.sql.
-- Connect as solvex_enterprise_runtime to check the same privileges as Kinetic.
-- Reads PostgreSQL catalog metadata only; does not read application rows.
BEGIN TRANSACTION READ ONLY;

WITH required_tables(name) AS (
  VALUES ('marketplace_canonical_products'),
         ('marketplace_canonical_product_versions'),
         ('marketplace_lifecycle_events'),
         ('marketplace_learning_records')
),
required_functions(name, arguments) AS (
  VALUES ('read_canonical_published_marketplace_catalog', 0),
         ('read_canonical_marketplace_product', 1)
),
tables AS (
  SELECT r.name, c.oid, c.relkind, c.relrowsecurity, c.relforcerowsecurity
    FROM required_tables r
    LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'solvex_enterprise'
    LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = r.name
),
checks AS (
  SELECT CASE
    WHEN oid IS NULL OR relkind NOT IN ('r', 'p') THEN 'MARKETPLACE_SCHEMA_MISSING'
    WHEN NOT relrowsecurity OR NOT relforcerowsecurity OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p
       WHERE p.polrelid = t.oid AND p.polname = t.name || '_tenant_isolation'
    ) THEN 'MARKETPLACE_SCHEMA_SECURITY_INVALID'
    WHEN NOT has_table_privilege(current_user, oid, 'SELECT')
      OR NOT has_table_privilege(current_user, oid, 'INSERT') THEN 'MARKETPLACE_RUNTIME_PERMISSION_DENIED'
    WHEN name = 'marketplace_canonical_products' AND EXISTS (
      SELECT 1
        FROM unnest(ARRAY['state','current_version','artifact_sha256','source_sha256',
          'listed_price_cents','currency','license_class','publication_blocked_reasons',
          'record_json','updated_at','candidate_id']) AS required(column_name)
       WHERE NOT COALESCE(CASE WHEN EXISTS (
         SELECT 1 FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = t.oid AND a.attname = required.column_name AND NOT a.attisdropped
       ) THEN has_column_privilege(current_user, t.oid, required.column_name, 'UPDATE')
         ELSE false END, false)
    ) THEN 'MARKETPLACE_RUNTIME_PERMISSION_DENIED'
    ELSE 'READY'
  END AS diagnostic
  FROM tables t
  UNION ALL
  SELECT CASE
    WHEN f.oid IS NULL THEN 'MARKETPLACE_SCHEMA_MISSING'
    WHEN NOT f.prosecdef THEN 'MARKETPLACE_SCHEMA_SECURITY_INVALID'
    WHEN NOT has_function_privilege(current_user, f.oid, 'EXECUTE') THEN 'MARKETPLACE_RUNTIME_PERMISSION_DENIED'
    ELSE 'READY'
  END
  FROM required_functions r
  LEFT JOIN pg_catalog.pg_namespace fn ON fn.nspname = 'solvex_enterprise'
  LEFT JOIN pg_catalog.pg_proc f
    ON f.pronamespace = fn.oid AND f.proname = r.name
   AND f.pronargs = r.arguments
   AND (r.arguments = 0 OR f.proargtypes[0] = 25::oid)
  UNION ALL
  SELECT CASE
    WHEN n.oid IS NULL THEN 'MARKETPLACE_SCHEMA_MISSING'
    WHEN NOT has_schema_privilege(current_user, n.oid, 'USAGE') THEN 'MARKETPLACE_RUNTIME_PERMISSION_DENIED'
    ELSE 'READY'
  END
  FROM (SELECT 1) anchor
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'solvex_enterprise'
)
SELECT CASE
  WHEN bool_or(diagnostic = 'MARKETPLACE_SCHEMA_MISSING') THEN 'MARKETPLACE_SCHEMA_MISSING'
  WHEN bool_or(diagnostic = 'MARKETPLACE_SCHEMA_SECURITY_INVALID') THEN 'MARKETPLACE_SCHEMA_SECURITY_INVALID'
  WHEN bool_or(diagnostic = 'MARKETPLACE_RUNTIME_PERMISSION_DENIED') THEN 'MARKETPLACE_RUNTIME_PERMISSION_DENIED'
  ELSE 'READY'
END AS diagnostic
FROM checks;

SELECT r.name AS required_table,
       c.oid IS NOT NULL AS present,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
  FROM (VALUES
    ('marketplace_canonical_products'),
    ('marketplace_canonical_product_versions'),
    ('marketplace_lifecycle_events'),
    ('marketplace_learning_records')
  ) AS r(name)
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'solvex_enterprise'
  LEFT JOIN pg_catalog.pg_class c
    ON c.relnamespace = n.oid AND c.relname = r.name AND c.relkind IN ('r', 'p')
 ORDER BY r.name;

COMMIT;
