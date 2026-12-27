import { createHash, randomUUID } from 'node:crypto';
import { Pool } from '@neondatabase/serverless';

export interface DaisyNeonMemoryRecord {
  bubbleId: string;
  tenantId: string;
  sourceId: string;
  sourceType: string;
  version: number;
  content: string;
  contentSha256: string;
  sourceSha256: string;
  capturedContentSha256: string;
  evidenceRefs: string[];
  verification: 'UNREVIEWED' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'CONFLICTED';
  licenseStatus: 'UNKNOWN' | 'AUTHORIZED' | 'RESTRICTED' | 'PROHIBITED';
  paradoxIds: string[];
  nodeIds: string[];
  tetherIds: string[];
  context?: Record<string, unknown>;
  history?: Array<Record<string, unknown>>;
  capturedAt: string;
}
export interface DaisyNeonMemoryRecall {
  status: 'AVAILABLE' | 'EMPTY' | 'BLOCKED' | 'NOT_CONFIGURED';
  count: number;
  memories: Array<Pick<DaisyNeonMemoryRecord, 'bubbleId' | 'version' | 'content' | 'verification' | 'licenseStatus' | 'sourceType'> & { updatedAt: string }>;
  reason?: string;
}
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const sha = (v: string) => /^[a-f0-9]{64}$/i.test(v);

export class NeonDaisyLearningBubbleStore {
  private constructor(private readonly pool: Pool, private readonly tenantId: string) {}

  static async fromEnvironment(tenantId: string, env: NodeJS.ProcessEnv = process.env) {
    if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(tenantId)) throw new Error('DAISY_MEMORY_TENANT_INVALID');
    const url = env.DAISY_MEMORY_DATABASE_URL || env.DATABASE_URL || env.NEON_DATABASE_URL;
    if (!url) throw new Error('DAISY_MEMORY_DATABASE_NOT_CONFIGURED');
    const host = new URL(url).hostname.toLowerCase();
    const expected = env.DAISY_MEMORY_EXPECTED_DB_HOST;
    const environment = env.SOLVEX_ENV;
    if (!expected || host !== expected.toLowerCase()) throw new Error('DAISY_MEMORY_DATABASE_HOST_MISMATCH');
    if (environment === 'production' && host !== 'ep-shy-salad-aynlw4d5-pooler.c-5.us-east-2.aws.neon.tech') throw new Error('DAISY_MEMORY_PRODUCTION_DATABASE_NOT_ALLOWLISTED');
    if (['staging','sandbox','development'].includes(environment ?? '') && host !== 'ep-jolly-bird-ayih6ao2-pooler.c-5.us-east-2.aws.neon.tech') throw new Error('DAISY_MEMORY_NONPRODUCTION_DATABASE_NOT_ALLOWLISTED');
    if (!['production','staging','sandbox','development'].includes(environment ?? '')) throw new Error('DAISY_MEMORY_ENVIRONMENT_INVALID');
    const pool = new Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 });
    const store = new NeonDaisyLearningBubbleStore(pool, tenantId);
    try { await store.verifySchema(); return store; }
    catch (error) { await pool.end().catch(() => undefined); throw error; }
  }

  private async withTenant<T>(fn: (client: any) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [this.tenantId]);
      const value = await fn(client);
      try {
        await client.query('COMMIT');
      } catch {
        // A lost connection during COMMIT can leave the outcome indeterminate.
        // Never report this as a confirmed rollback to the caller.
        throw new Error('DAISY_MEMORY_COMMIT_OUTCOME_UNKNOWN');
      }
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  private async verifySchema() {
    const c = await this.pool.connect();
    try {
      const result = await c.query(`SELECT c.relrowsecurity, c.relforcerowsecurity, p.qual, p.with_check,
          r.rolsuper, r.rolbypassrls,
          has_schema_privilege(current_user,'solvex_enterprise','USAGE') AS schema_usage,
          has_table_privilege(current_user,'solvex_enterprise.daisy_learning_bubbles','SELECT') AS can_select,
          has_table_privilege(current_user,'solvex_enterprise.daisy_learning_bubbles','INSERT') AS can_insert,
          has_column_privilege(current_user,'solvex_enterprise.daisy_learning_bubbles','bubble_id','UPDATE') AS can_update_bubble_id,
          has_column_privilege(current_user,'solvex_enterprise.daisy_learning_bubbles','updated_at','UPDATE') AS can_update_timestamp
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_roles r ON r.rolname=current_user
        LEFT JOIN pg_policies p ON p.schemaname=n.nspname AND p.tablename=c.relname
        WHERE n.nspname='solvex_enterprise' AND c.relname='daisy_learning_bubbles'
          AND p.policyname='daisy_learning_bubbles_tenant_isolation'`);
      const row = result.rows[0];
      if (!row?.relrowsecurity || !row?.relforcerowsecurity || row.rolsuper || row.rolbypassrls ||
          !row.schema_usage || !row.can_select || !row.can_insert || !row.can_update_bubble_id || !row.can_update_timestamp ||
          !row.qual?.includes("current_setting('app.tenant_id'") ||
          !row.with_check?.includes("current_setting('app.tenant_id'")) {
        throw new Error('DAISY_MEMORY_FORCED_TENANT_RLS_NOT_READY');
      }
      const queue = await c.query(`SELECT q.relrowsecurity, q.relforcerowsecurity,
          has_table_privilege(current_user,'solvex_enterprise.mmti_track_jobs','SELECT') AS can_select,
          has_table_privilege(current_user,'solvex_enterprise.mmti_track_jobs','INSERT') AS can_insert,
          p.cmd, p.roles, p.qual, p.with_check
        FROM pg_class q JOIN pg_namespace n ON n.oid=q.relnamespace
        LEFT JOIN pg_policies p ON p.schemaname=n.nspname AND p.tablename=q.relname
          AND p.policyname='mmti_track_jobs_tenant_isolation'
        WHERE n.nspname='solvex_enterprise' AND q.relname='mmti_track_jobs'`);
      const queuePolicy = queue.rows[0];
      if (!queuePolicy?.relrowsecurity || !queuePolicy?.relforcerowsecurity || !queuePolicy.can_select || !queuePolicy.can_insert ||
          queuePolicy.cmd !== 'ALL' || !queuePolicy.roles?.includes('solvex_enterprise_runtime') ||
          !queuePolicy.qual?.includes("current_setting('app.tenant_id'") ||
          !queuePolicy.with_check?.includes("current_setting('app.tenant_id'")) {
        throw new Error('DAISY_MEMORY_ATOMIC_QUEUE_RLS_NOT_READY');
      }
    } finally { c.release(); }
  }

  async save(record: DaisyNeonMemoryRecord, options: { enqueueIndexRebuild?: boolean } = {}): Promise<number> {
    if (record.tenantId !== this.tenantId || !record.content.trim() || record.content.length > 100000 ||
        !sha(record.contentSha256) || !sha(record.sourceSha256) || !sha(record.capturedContentSha256) ||
        hash(record.content) !== record.contentSha256 || record.verification !== 'UNREVIEWED' ||
        record.licenseStatus !== 'UNKNOWN' || !Array.isArray(record.evidenceRefs)) {
      throw new Error('DAISY_MEMORY_RECORD_VALIDATION_FAILED');
    }
    return this.withTenant(async c => {
      const result = await c.query(`INSERT INTO solvex_enterprise.daisy_learning_bubbles
        (bubble_id,tenant_id,source_id,source_type,version,content,content_sha256,source_sha256,captured_content_sha256,
         evidence_refs,verification,license_status,training_eligibility,paradox_ids,node_ids,tether_ids,context,history,captured_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,'INELIGIBLE',$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17::jsonb,$18::timestamptz)
        ON CONFLICT (tenant_id,source_id) DO UPDATE SET
          bubble_id=EXCLUDED.bubble_id,version=solvex_enterprise.daisy_learning_bubbles.version+1,content=EXCLUDED.content,content_sha256=EXCLUDED.content_sha256,
          source_sha256=EXCLUDED.source_sha256,captured_content_sha256=EXCLUDED.captured_content_sha256,
          evidence_refs=EXCLUDED.evidence_refs,verification='UNREVIEWED',license_status='UNKNOWN',
          training_eligibility='INELIGIBLE',paradox_ids=EXCLUDED.paradox_ids,node_ids=EXCLUDED.node_ids,
          tether_ids=EXCLUDED.tether_ids,context=EXCLUDED.context,history=solvex_enterprise.daisy_learning_bubbles.history || EXCLUDED.history,
          captured_at=EXCLUDED.captured_at,updated_at=NOW() RETURNING version,bubble_id`,
      [record.bubbleId,record.tenantId,record.sourceId,record.sourceType,record.version,record.content,record.contentSha256,
       record.sourceSha256,record.capturedContentSha256,JSON.stringify(record.evidenceRefs),'UNREVIEWED','UNKNOWN',
       JSON.stringify(record.paradoxIds),JSON.stringify(record.nodeIds),JSON.stringify(record.tetherIds),
       JSON.stringify(record.context ?? {}),JSON.stringify(record.history ?? []),record.capturedAt]);
      const persistedVersion = Number(result.rows[0]?.version ?? record.version);
      if (options.enqueueIndexRebuild) {
        if (this.tenantId !== 'daisy-system') throw new Error('DAISY_MEMORY_INDEX_TENANT_REJECTED');
        const bubbleId = String(result.rows[0]?.bubble_id ?? record.bubbleId);
        const jobKey = 'bubble:' + bubbleId + ':v' + persistedVersion;
        const payload = JSON.stringify({ operation: 'REBUILD_MEMORY_INDEX', bubbleId, version: persistedVersion });
        await c.query(`INSERT INTO solvex_enterprise.mmti_track_jobs
          (id,tenant_id,track,job_key,payload,max_attempts)
          VALUES($1::uuid,'daisy-system','RECURSIVE_MEMORY',$2,$3::jsonb,8)
          ON CONFLICT(tenant_id,track,job_key) DO NOTHING`, [randomUUID(), jobKey, payload]);
        const acknowledged = await c.query(`SELECT id FROM solvex_enterprise.mmti_track_jobs
          WHERE tenant_id='daisy-system' AND track='RECURSIVE_MEMORY' AND job_key=$1 LIMIT 1`, [jobKey]);
        if (acknowledged.rows.length !== 1) throw new Error('DAISY_MEMORY_INDEX_QUEUE_NOT_DURABLY_ACKNOWLEDGED');
      }
      return persistedVersion;
    });
  }

  async rebuildIndex(targetBubbleId: string, minimumVersion: number) {
    if (this.tenantId !== 'daisy-system') throw new Error('DAISY_MEMORY_INDEX_TENANT_REJECTED');
    if (!/^[0-9a-f-]{36}$/i.test(targetBubbleId) || !Number.isInteger(minimumVersion) || minimumVersion < 1) {
      throw new Error('DAISY_MEMORY_INDEX_TARGET_INVALID');
    }
    return this.withTenant(async c => {
      const policy = await c.query(`SELECT c.relrowsecurity, c.relforcerowsecurity, r.rolsuper, r.rolbypassrls,
          has_schema_privilege(current_user,'solvex_enterprise','USAGE') AS schema_usage,
          has_table_privilege(current_user,'solvex_enterprise.daisy_memory_indexes','SELECT') AS can_select,
          has_table_privilege(current_user,'solvex_enterprise.daisy_memory_indexes','INSERT') AS can_insert,
          has_table_privilege(current_user,'solvex_enterprise.daisy_memory_indexes','UPDATE') AS can_update,
          p.cmd, p.qual, p.with_check
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        JOIN pg_roles r ON r.rolname=current_user
        LEFT JOIN pg_policies p ON p.schemaname=n.nspname AND p.tablename=c.relname
          AND p.policyname='daisy_memory_indexes_tenant_isolation'
          AND p.roles @> ARRAY[current_user::name]
        WHERE n.nspname='solvex_enterprise' AND c.relname='daisy_memory_indexes'`);
      const guard = policy.rows[0];
      if (!guard?.relrowsecurity || !guard?.relforcerowsecurity || guard.rolsuper || guard.rolbypassrls ||
          !guard.schema_usage || !guard.can_select || !guard.can_insert || !guard.can_update ||
          guard.cmd !== 'ALL' || !guard.qual?.includes("current_setting('app.tenant_id'") ||
          !guard.with_check?.includes("current_setting('app.tenant_id'")) {
        throw new Error('DAISY_MEMORY_INDEX_FORCED_TENANT_RLS_NOT_READY');
      }
      const target = await c.query(`SELECT bubble_id,version,content,content_sha256
        FROM solvex_enterprise.daisy_learning_bubbles
        WHERE tenant_id=current_setting('app.tenant_id',true) AND bubble_id=$1::uuid LIMIT 1`, [targetBubbleId]);
      const selected = target.rows[0];
      if (!selected || Number(selected.version) < minimumVersion ||
          hash(String(selected.content)) !== String(selected.content_sha256)) {
        throw new Error('DAISY_MEMORY_INDEX_SOURCE_NOT_DURABLE_OR_HASH_MISMATCH');
      }
      const result = await c.query(`SELECT bubble_id,version,content,content_sha256,source_type,paradox_ids,node_ids,tether_ids
        FROM solvex_enterprise.daisy_learning_bubbles
        WHERE tenant_id=current_setting('app.tenant_id',true) ORDER BY bubble_id`);
      const terms = (value: string) => [...new Set(value.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].sort();
      const records = result.rows.map((row: any) => {
        const content = String(row.content);
        if (hash(content) !== String(row.content_sha256)) throw new Error('DAISY_MEMORY_INDEX_RECORD_HASH_MISMATCH');
        return { bubbleId:String(row.bubble_id),version:Number(row.version),contentSha256:String(row.content_sha256),
          terms:terms([content,String(row.source_type),...(row.paradox_ids ?? []),...(row.node_ids ?? []),...(row.tether_ids ?? [])].join(' ')) };
      });
      const index = { schema:'DAISY_MEMORY_INDEX_V1',tenantPartition:hash(this.tenantId),generatedAt:new Date().toISOString(),records };
      const payload = JSON.stringify(index);
      const indexSha256 = hash(payload);
      await c.query(`INSERT INTO solvex_enterprise.daisy_memory_indexes(tenant_id,index_sha256,index_payload,record_count,updated_at)
        VALUES($1,$2,$3::jsonb,$4,NOW())
        ON CONFLICT(tenant_id) DO UPDATE SET index_sha256=EXCLUDED.index_sha256,index_payload=EXCLUDED.index_payload,
          record_count=EXCLUDED.record_count,updated_at=NOW()`,[this.tenantId,indexSha256,payload,records.length]);
      return { indexSha256, recordCount:records.length, tenantPartition:hash(this.tenantId) };
    });
  }

  async recall(query: string, limit = 5): Promise<DaisyNeonMemoryRecall> {
    if (!query.trim()) return { status:'BLOCKED',count:0,memories:[],reason:'MEMORY_QUERY_REQUIRED' };
    const tokens = [...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].slice(0,20);
    if (!tokens.length) return { status:'EMPTY',count:0,memories:[] };
    return this.withTenant(async c => {
      const result = await c.query(`SELECT bubble_id,version,content,verification,license_status,source_type,updated_at
        FROM solvex_enterprise.daisy_learning_bubbles
        WHERE tenant_id=current_setting('app.tenant_id',true)
          AND to_tsvector('simple',content) @@ to_tsquery('simple',$1)
        ORDER BY ts_rank(to_tsvector('simple',content),to_tsquery('simple',$1)) DESC, updated_at DESC LIMIT $2`, [tokens.join(' | '),Math.max(1,Math.min(10,limit))]);
      const memories = result.rows.map((r:any) => ({bubbleId:r.bubble_id,version:r.version,content:r.content,
        verification:r.verification,licenseStatus:r.license_status,sourceType:r.source_type,updatedAt:new Date(r.updated_at).toISOString()}));
      return {status:memories.length?'AVAILABLE':'EMPTY',count:memories.length,memories};
    });
  }

  async close() { await this.pool.end(); }
}
