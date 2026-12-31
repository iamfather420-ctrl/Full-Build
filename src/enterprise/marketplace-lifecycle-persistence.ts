import { withTenantContext } from "./tenant-context.js";
import type { MarketplaceLearningRecord, MarketplaceLifecycleRecord } from "./marketplace-lifecycle-store.js";

export class MarketplacePersistenceMigrationPending extends Error {
  constructor(message = "MARKETPLACE_PERSISTENCE_MIGRATION_PENDING") {
    super(message);
    this.name = "MarketplacePersistenceMigrationPending";
  }
}

type DurableBackend = "memory" | "file" | "postgres";

interface SerializedArtifact extends Omit<MarketplaceLifecycleRecord["artifact"], "bytes"> {
  bytesBase64: string;
}

interface SerializedRecord extends Omit<MarketplaceLifecycleRecord, "artifact"> {
  artifact: SerializedArtifact;
}

const snapshots = new Map<string, string>();
let postgresTablesAvailable: boolean | null = null;
let negativeProbeRetryAt = 0;
let pendingProbe: Promise<boolean> | null = null;
let probeGeneration = 0;
const NEGATIVE_PROBE_RETRY_MS = 30_000;

function durablePath(): string | null {
  const path = process.env.SOLVEX_MARKETPLACE_LIFECYCLE_STORE_PATH?.trim();
  return path || null;
}

function databaseUrl(): string | null {
  const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL?.trim();
  return url || null;
}

export function marketplacePersistenceBackend(): DurableBackend {
  if (databaseUrl()) return "postgres";
  if (durablePath()) return "file";
  return "memory";
}

export function resetMarketplaceLifecyclePersistenceProbe(): void {
  postgresTablesAvailable = null;
  persistenceDiagnostic = "MARKETPLACE_DATABASE_NOT_CONFIGURED";
  negativeProbeRetryAt = 0;
  pendingProbe = null;
  probeGeneration += 1;
  snapshots.clear();
}

function serializeRecord(record: MarketplaceLifecycleRecord): SerializedRecord {
  const { bytes, ...artifact } = record.artifact;
  return {
    ...record,
    artifact: {
      ...artifact,
      bytesBase64: Buffer.from(bytes).toString("base64"),
    },
  };
}

function deserializeRecord(value: SerializedRecord): MarketplaceLifecycleRecord {
  const { bytesBase64, ...artifact } = value.artifact;
  return {
    ...value,
    artifact: {
      ...artifact,
      bytes: Uint8Array.from(Buffer.from(bytesBase64, "base64")),
    },
  };
}

async function runtimeDatabase() {
  const url = databaseUrl();
  if (!url) throw new MarketplacePersistenceMigrationPending("Enterprise runtime database is not configured.");
  const { neon } = await import("@neondatabase/serverless");
  return neon(url);
}

type PersistenceDiagnostic =
  | "READY"
  | "MARKETPLACE_SCHEMA_MISSING"
  | "MARKETPLACE_SCHEMA_SECURITY_INVALID"
  | "MARKETPLACE_RUNTIME_PERMISSION_DENIED"
  | "MARKETPLACE_DATABASE_QUERY_FAILED"
  | "MARKETPLACE_DATABASE_NOT_CONFIGURED"
  | "MARKETPLACE_POSTGRES_NOT_CONFIGURED";

let persistenceDiagnostic: PersistenceDiagnostic = "MARKETPLACE_DATABASE_NOT_CONFIGURED";

// Catalog metadata only. Keep in sync with scripts/inspect_marketplace_persistence_readonly.sql.
export const MARKETPLACE_PERSISTENCE_PROBE_SQL = `WITH required_tables(name) AS (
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
FROM checks`;

async function probePostgresTables(): Promise<boolean> {
  if (!databaseUrl()) return false;
  if (postgresTablesAvailable === true) return true;
  if (postgresTablesAvailable === false && Date.now() < negativeProbeRetryAt) return false;
  if (pendingProbe) return pendingProbe;
  const generation = probeGeneration;
  // Missing migrations and transient database errors remain fail-closed, but
  // should not block the marketplace until the service restarts.
  const probe = (async () => {
    let diagnostic: PersistenceDiagnostic = "MARKETPLACE_DATABASE_QUERY_FAILED";
    try {
      const sql = await runtimeDatabase();
      const rows = await sql.query(MARKETPLACE_PERSISTENCE_PROBE_SQL) as Array<{ diagnostic?: unknown }>;
      const value = rows[0]?.diagnostic;
      if (value === "READY" || value === "MARKETPLACE_SCHEMA_MISSING"
          || value === "MARKETPLACE_SCHEMA_SECURITY_INVALID"
          || value === "MARKETPLACE_RUNTIME_PERMISSION_DENIED") {
        diagnostic = value;
      }
    } catch {
      // Do not expose connection details, SQL errors, or credentials.
      diagnostic = "MARKETPLACE_DATABASE_QUERY_FAILED";
    }
    const available = diagnostic === "READY";
    if (generation === probeGeneration) {
      postgresTablesAvailable = available;
      persistenceDiagnostic = diagnostic;
      negativeProbeRetryAt = available ? 0 : Date.now() + NEGATIVE_PROBE_RETRY_MS;
      pendingProbe = null;
    }
    return available;
  })();
  pendingProbe = probe;
  return probe;
}

export async function marketplaceDurablePersistenceReady(): Promise<{
  backend: DurableBackend;
  ready: boolean;
  reason: string | null;
  diagnostic?: PersistenceDiagnostic;
}> {
  const backend = marketplacePersistenceBackend();
  if (backend === "memory") {
    return { backend, ready: true, reason: null };
  }
  if (backend === "file") {
    return { backend, ready: true, reason: null };
  }
  const tables = await probePostgresTables();
  return tables
    ? { backend, ready: true, reason: null, diagnostic: "READY" }
    : {
        backend,
        ready: false,
        // Preserve the existing closed state understood by deployed clients.
        reason: "MARKETPLACE_PERSISTENCE_MIGRATION_PENDING",
        diagnostic: persistenceDiagnostic === "READY" ? "MARKETPLACE_DATABASE_QUERY_FAILED" : persistenceDiagnostic,
      };
}

async function writeFileSnapshot(records: MarketplaceLifecycleRecord[], learning: MarketplaceLearningRecord[]): Promise<void> {
  const path = durablePath();
  if (!path) return;
  const { writeFileSync, mkdirSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({
    records: records.map(serializeRecord),
    learning,
  }));
}

async function readFileSnapshot(): Promise<{ records: MarketplaceLifecycleRecord[]; learning: MarketplaceLearningRecord[] } | null> {
  const path = durablePath();
  if (!path) return null;
  const { existsSync, readFileSync } = await import("node:fs");
  if (!existsSync(path)) return { records: [], learning: [] };
  const parsed = JSON.parse(readFileSync(path, "utf8")) as {
    records: SerializedRecord[];
    learning: MarketplaceLearningRecord[];
  };
  return {
    records: (parsed.records ?? []).map(deserializeRecord),
    learning: parsed.learning ?? [],
  };
}

export async function persistMarketplaceLifecycleRecord(record: MarketplaceLifecycleRecord): Promise<void> {
  const backend = marketplacePersistenceBackend();
  if (backend === "memory") return;
  if (backend === "file") {
    snapshots.set(`${record.tenantId}:${record.jobId}`, JSON.stringify(serializeRecord(record)));
    return;
  }
  const ready = await probePostgresTables();
  if (!ready) {
    throw new MarketplacePersistenceMigrationPending();
  }
  const sql = await runtimeDatabase();
  const serialized = serializeRecord(record);
  await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${record.tenantId}, true)`,
    sql`
      INSERT INTO solvex_enterprise.marketplace_canonical_products (
        product_id, tenant_id, job_id, slug, candidate_id, state, current_version,
        artifact_sha256, source_sha256, listed_price_cents, currency, license_class,
        publication_blocked_reasons, record_json, updated_at
      ) VALUES (
        ${record.productId}::uuid, ${record.tenantId}, ${record.jobId}, ${record.slug},
        ${record.candidateId}, ${record.state}, ${record.artifact.version},
        ${record.artifact.artifactSha256}, ${record.artifact.sourceSha256},
        ${record.listedPriceCents}, ${record.currency}, ${record.licenseClass},
        ${JSON.stringify(record.publicationBlockedReasons)}::jsonb,
        ${JSON.stringify(serialized)}::jsonb, ${record.updatedAt}::timestamptz
      )
      ON CONFLICT (tenant_id, job_id) DO UPDATE SET
        state = EXCLUDED.state,
        current_version = EXCLUDED.current_version,
        artifact_sha256 = EXCLUDED.artifact_sha256,
        source_sha256 = EXCLUDED.source_sha256,
        listed_price_cents = EXCLUDED.listed_price_cents,
        currency = EXCLUDED.currency,
        license_class = EXCLUDED.license_class,
        publication_blocked_reasons = EXCLUDED.publication_blocked_reasons,
        record_json = EXCLUDED.record_json,
        updated_at = EXCLUDED.updated_at,
        candidate_id = EXCLUDED.candidate_id
    `,
  );
  await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${record.tenantId}, true)`,
    sql`
      INSERT INTO solvex_enterprise.marketplace_canonical_product_versions (
        id, tenant_id, product_id, job_id, version, artifact_sha256, source_sha256,
        state, artifact_bytes, provenance, recorded_at
      ) VALUES (
        ${record.artifact.artifactId}::uuid, ${record.tenantId}, ${record.productId}::uuid,
        ${record.jobId}, ${record.artifact.version}, ${record.artifact.artifactSha256},
        ${record.artifact.sourceSha256}, ${record.state}, ${Buffer.from(record.artifact.bytes)},
        ${JSON.stringify(record.artifact.provenance)}::jsonb, ${record.updatedAt}::timestamptz
      )
      ON CONFLICT (tenant_id, product_id, version) DO NOTHING
    `,
  );
  await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${record.tenantId}, true)`,
    sql`
      INSERT INTO solvex_enterprise.marketplace_lifecycle_events (
        id, tenant_id, product_id, job_id, event_type, artifact_sha256, payload
      ) VALUES (
        ${crypto.randomUUID()}::uuid, ${record.tenantId}, ${record.productId}::uuid, ${record.jobId},
        ${record.state}, ${record.artifact.artifactSha256},
        ${JSON.stringify({ blocked: record.publicationBlockedReasons, version: record.artifact.version })}::jsonb
      )
    `,
  );
}

export async function persistMarketplaceLearningRecord(record: MarketplaceLearningRecord): Promise<void> {
  const backend = marketplacePersistenceBackend();
  if (backend !== "postgres") return;
  const ready = await probePostgresTables();
  if (!ready) throw new MarketplacePersistenceMigrationPending();
  const sql = await runtimeDatabase();
  await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${record.tenantId}, true)`,
    sql`
      INSERT INTO solvex_enterprise.marketplace_learning_records (
        id, tenant_id, job_id, artifact_sha256, stage, outcome, diagnostics,
        remaining_limitations, next_improvement_opportunities, evidence_sha256, created_at
      ) VALUES (
        ${record.id}::uuid, ${record.tenantId}, ${record.jobId}, ${record.artifactSha256},
        ${record.stage}, ${record.outcome}, ${JSON.stringify(record.diagnostics)}::jsonb,
        ${JSON.stringify(record.remainingLimitations)}::jsonb,
        ${JSON.stringify(record.nextImprovementOpportunities)}::jsonb,
        ${record.evidenceSha256}, ${record.createdAt}::timestamptz
      )
      ON CONFLICT (id) DO NOTHING
    `,
  );
}

function mapLearningRow(row: Record<string, unknown>): MarketplaceLearningRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    jobId: String(row.job_id),
    artifactSha256: String(row.artifact_sha256),
    stage: String(row.stage),
    outcome: row.outcome as "FAILED" | "BLOCKED",
    diagnostics: Array.isArray(row.diagnostics) ? row.diagnostics as string[] : [],
    remainingLimitations: Array.isArray(row.remaining_limitations) ? row.remaining_limitations as string[] : [],
    nextImprovementOpportunities: Array.isArray(row.next_improvement_opportunities)
      ? row.next_improvement_opportunities as string[] : [],
    evidenceSha256: String(row.evidence_sha256),
    createdAt: String(row.created_at),
  };
}

export async function loadDurableMarketplaceLifecycle(tenantId?: string): Promise<{
  records: MarketplaceLifecycleRecord[];
  learning: MarketplaceLearningRecord[];
} | null> {
  const backend = marketplacePersistenceBackend();
  if (backend === "memory") return null;
  if (backend === "file") return readFileSnapshot();
  const ready = await probePostgresTables();
  if (!ready) return null;
  const sql = await runtimeDatabase();
  if (!tenantId) {
    const rows = await sql`SELECT record_json FROM solvex_enterprise.read_canonical_published_marketplace_catalog()`;
    return {
      records: (rows as Array<{ record_json: SerializedRecord }>).map(row => deserializeRecord(row.record_json)),
      learning: [],
    };
  }
  const rows = await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`,
    sql`
      SELECT record_json
        FROM solvex_enterprise.marketplace_canonical_products
       WHERE tenant_id = ${tenantId}
    `,
  );
  const learningRows = await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`,
    sql`
      SELECT id, tenant_id, job_id, artifact_sha256, stage, outcome, diagnostics,
             remaining_limitations, next_improvement_opportunities, evidence_sha256, created_at
        FROM solvex_enterprise.marketplace_learning_records
       WHERE tenant_id = ${tenantId}
    `,
  );
  return {
    records: (rows as Array<{ record_json: SerializedRecord }>).map(row => deserializeRecord(row.record_json)),
    learning: (learningRows as Array<Record<string, unknown>>).map(mapLearningRow),
  };
}

export async function loadPublishedCanonicalCatalog(): Promise<MarketplaceLifecycleRecord[] | null> {
  const loaded = await loadDurableMarketplaceLifecycle();
  return loaded?.records.filter(record => record.state === "PUBLISHED") ?? null;
}

export async function flushMarketplaceLifecycleFileStore(
  records: MarketplaceLifecycleRecord[],
  learning: MarketplaceLearningRecord[],
): Promise<void> {
  if (marketplacePersistenceBackend() !== "file") return;
  await writeFileSnapshot(records, learning);
}

export function exportMarketplaceLifecycleSnapshot(record: MarketplaceLifecycleRecord): string {
  return JSON.stringify(serializeRecord(record));
}

export function importMarketplaceLifecycleSnapshot(serialized: string): MarketplaceLifecycleRecord {
  return deserializeRecord(JSON.parse(serialized) as SerializedRecord);
}
