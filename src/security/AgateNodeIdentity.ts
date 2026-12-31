import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface AgateNodeRecord {
  tenant_id: string; node_id: string; company_name: string; solution_id: string; key_id: string;
  wrapped_key_iv: string; wrapped_key_tag: string; wrapped_key_ciphertext: string; status: 'ACTIVE' | 'REVOKED';
}
export interface AgateEntitlementVerifier {
  assertEntitled(input: { tenantId: string; companyName: string; solutionId: string; nodeId: string }): Promise<void>;
}
export interface AgateDbClient { query<T = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }>; release(): void; }
export interface AgateDbPool { connect(): Promise<AgateDbClient>; }
export interface AgateProvisionedNode { node_id: string; company_name: string; solution_id: string; key_id: string; one_time_node_secret: string; }
export interface AgateVerifiedIdentity { tenant_id: string; node_id: string; company_name: string; solution_id: string; key_id: string; timestamp: number; nonce: string; }

const HEADER_LENGTH = 380;
const COMPANY = /^[A-Za-z0-9][A-Za-z0-9 .,&'()_+-]{0,79}$/;
const NODE = /^NODE-[0-9]{2,6}$/;
const IDENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const HEX32 = /^[a-f0-9]{32}$/;

function fail(reason: string): never { throw new Error('AGATE_BLOCKED:' + reason); }
function canonical(company: string, node: string, solution: string, keyId: string, timestamp: number, nonce: string): string {
  return `AGATE|1|COMPANY=${company}|NODE=${node}|SOLUTION=${solution}|KEY=${keyId}|TS=${timestamp}|NONCE=${nonce}`;
}
function validateIdentity(company: string, node: string, solution: string, keyId: string): void {
  if (!COMPANY.test(company)) fail('COMPANY_NAME_INVALID');
  if (!NODE.test(node)) fail('NODE_ID_INVALID');
  if (!IDENT.test(solution)) fail('SOLUTION_ID_INVALID');
  if (!IDENT.test(keyId)) fail('KEY_ID_INVALID');
}
function wrapKey(key: Buffer, root: Buffer, aad: string) {
  const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', root, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8')); const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
  return { iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), ciphertext: ciphertext.toString('base64') };
}
function unwrapKey(record: AgateNodeRecord, root: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', root, Buffer.from(record.wrapped_key_iv, 'hex'));
  decipher.setAAD(Buffer.from(`${record.tenant_id}|${record.node_id}|${record.key_id}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(record.wrapped_key_tag, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(record.wrapped_key_ciphertext, 'base64')), decipher.final()]);
}

/** AGATE identity, per-node key provisioning and durable replay protection for Full-Build. */
export class AgateNodeIdentityService {
  private readonly rootKey: Buffer;
  constructor(private readonly pool: AgateDbPool, private readonly tenantId: string, rootKeyHex = process.env.SOLVEX_NODE_KEY_ENCRYPTION_KEY ?? '', private readonly entitlementVerifier?: AgateEntitlementVerifier) {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(tenantId)) fail('TENANT_ID_REQUIRED');
    if (!/^[a-fA-F0-9]{64}$/.test(rootKeyHex)) fail('SOLVEX_NODE_KEY_ENCRYPTION_KEY_MUST_BE_32_BYTES_HEX');
    this.rootKey = Buffer.from(rootKeyHex, 'hex');
  }

  private async withTenant<T>(fn: (client: AgateDbClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE solvex_agate_runtime');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [this.tenantId]);
      const posture = await client.query<{ rolbypassrls: boolean; rolsuper: boolean }>(
        'SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user'
      );
      if (posture.rows.length !== 1 || posture.rows[0].rolbypassrls || posture.rows[0].rolsuper) {
        fail('DATABASE_ROLE_MUST_NOT_BYPASS_ROW_LEVEL_SECURITY');
      }
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) { await client.query('ROLLBACK').catch(() => undefined); throw error; }
    finally { client.release(); }
  }

  /** Call only after the authoritative marketplace/license layer confirms the purchased solution entitlement. */
  async provisionNode(input: { companyName: string; nodeId: string; solutionId: string }): Promise<AgateProvisionedNode> {
    if (!this.entitlementVerifier) fail('AUTHORITATIVE_ENTITLEMENT_VERIFIER_UNAVAILABLE');
    await this.entitlementVerifier.assertEntitled({ tenantId: this.tenantId, companyName: input.companyName, solutionId: input.solutionId, nodeId: input.nodeId });
    const keyId = `KEY-${randomBytes(12).toString('hex')}`;
    validateIdentity(input.companyName, input.nodeId, input.solutionId, keyId);
    const nodeKey = randomBytes(32);
    const aad = `${this.tenantId}|${input.nodeId}|${keyId}`;
    const wrapped = wrapKey(nodeKey, this.rootKey, aad);
    await this.withTenant(async client => {
      const result = await client.query(
        `INSERT INTO agate.agate_node_identities (tenant_id,node_id,company_name,solution_id,key_id,wrapped_key_iv,wrapped_key_tag,wrapped_key_ciphertext,status,created_at)
         VALUES (current_setting('app.tenant_id',true),$1,$2,$3,$4,$5,$6,$7,'ACTIVE',NOW()) RETURNING node_id`,
        [input.nodeId,input.companyName,input.solutionId,keyId,wrapped.iv,wrapped.tag,wrapped.ciphertext]);
      if (result.rows.length !== 1) fail('NODE_PROVISIONING_NOT_CONFIRMED');
    });
    // The raw secret is returned exactly once and is never persisted or logged.
    return { node_id: input.nodeId, company_name: input.companyName, solution_id: input.solutionId, key_id: keyId, one_time_node_secret: nodeKey.toString('hex') };
  }

  createHeader(input: { companyName: string; nodeId: string; solutionId: string; keyId: string; nodeSecretHex: string; timestamp?: number; nonce?: string }): string {
    validateIdentity(input.companyName,input.nodeId,input.solutionId,input.keyId);
    if (!/^[a-fA-F0-9]{64}$/.test(input.nodeSecretHex)) fail('NODE_SECRET_INVALID');
    const timestamp = input.timestamp ?? Math.floor(Date.now()/1000);
    const nonce = input.nonce ?? randomBytes(16).toString('hex');
    if (!Number.isSafeInteger(timestamp) || timestamp < 0 || !HEX32.test(nonce)) fail('TIMESTAMP_OR_NONCE_INVALID');
    const body = canonical(input.companyName,input.nodeId,input.solutionId,input.keyId,timestamp,nonce);
    const mac = createHmac('sha256',Buffer.from(input.nodeSecretHex,'hex')).update(body,'ascii').digest('hex');
    const header = `${body}|MAC=${mac}`.padEnd(HEADER_LENGTH,' ');
    if (header.length !== HEADER_LENGTH || !header.startsWith('AGATE')) fail('HEADER_LENGTH_OR_PREFIX_INVALID');
    return header;
  }

  async revokeNode(nodeId: string): Promise<boolean> {
    if (!NODE.test(nodeId)) fail('NODE_ID_INVALID');
    return this.withTenant(async client => {
      const result = await client.query(
        "UPDATE agate.agate_node_identities SET status='REVOKED' WHERE tenant_id=current_setting('app.tenant_id',true) AND node_id=$1 AND status='ACTIVE' RETURNING node_id",
        [nodeId]
      );
      return result.rows.length === 1;
    });
  }

  /** Authenticates the header, checks company/node/solution binding, then atomically consumes its nonce in Neon. */
  async verifyAndConsume(headerBytes: Buffer, expected: { nodeId: string; solutionId: string; maxAgeSeconds?: number }): Promise<AgateVerifiedIdentity> {
    if (!Buffer.isBuffer(headerBytes) || headerBytes.length !== HEADER_LENGTH) fail('HEADER_MUST_BE_EXACTLY_380_BYTES');
    if (!headerBytes.every(byte => byte >= 0x20 && byte <= 0x7e)) fail('HEADER_MUST_BE_PRINTABLE_ASCII');
    const header = headerBytes.toString('ascii');
    if (!header.startsWith('AGATE')) fail('HEADER_MUST_START_WITH_AGATE');
    const fields = header.trimEnd().split('|');
    if (fields.length !== 9 || fields[0] !== 'AGATE' || fields[1] !== '1') fail('HEADER_STRUCTURE_INVALID');
    const parsed: Record<string,string> = {};
    for (const field of fields.slice(2)) { const index = field.indexOf('='); if (index < 1) fail('HEADER_FIELD_INVALID'); const key=field.slice(0,index), value=field.slice(index+1); if (parsed[key] !== undefined || !value) fail('HEADER_FIELD_DUPLICATE_OR_EMPTY'); parsed[key]=value; }
    if (Object.keys(parsed).sort().join(',') !== 'COMPANY,KEY,MAC,NODE,NONCE,SOLUTION,TS') fail('HEADER_FIELDS_INVALID');
    const timestamp = Number(parsed.TS);
    validateIdentity(parsed.COMPANY,parsed.NODE,parsed.SOLUTION,parsed.KEY);
    if (!Number.isSafeInteger(timestamp) || timestamp < 0 || !HEX32.test(parsed.NONCE) || !HEX64.test(parsed.MAC)) fail('HEADER_VALUE_INVALID');
    if (parsed.NODE !== expected.nodeId || parsed.SOLUTION !== expected.solutionId) fail('EXPECTED_NODE_OR_SOLUTION_MISMATCH');
    const maxAge = expected.maxAgeSeconds ?? 120; const now = Math.floor(Date.now()/1000);
    if (!Number.isSafeInteger(maxAge) || maxAge < 1 || timestamp > now + 5 || now - timestamp > maxAge) fail('HEADER_EXPIRED_OR_FUTURE_DATED');
    const identity = await this.withTenant(async client => {
      const result = await client.query<AgateNodeRecord>(
        `SELECT tenant_id,node_id,company_name,solution_id,key_id,wrapped_key_iv,wrapped_key_tag,wrapped_key_ciphertext,status
         FROM agate.agate_node_identities WHERE tenant_id=current_setting('app.tenant_id',true) AND node_id=$1 AND solution_id=$2 AND key_id=$3 AND status='ACTIVE' FOR UPDATE`,
        [parsed.NODE,parsed.SOLUTION,parsed.KEY]);
      if (result.rows.length !== 1) fail('ACTIVE_NODE_IDENTITY_NOT_FOUND');
      const record = result.rows[0];
      if (record.company_name !== parsed.COMPANY) fail('COMPANY_IDENTITY_MISMATCH');
      const nodeKey = unwrapKey(record,this.rootKey);
      const expectedMac = createHmac('sha256',nodeKey).update(canonical(parsed.COMPANY,parsed.NODE,parsed.SOLUTION,parsed.KEY,timestamp,parsed.NONCE),'ascii').digest();
      const suppliedMac = Buffer.from(parsed.MAC,'hex');
      if (expectedMac.length !== suppliedMac.length || !timingSafeEqual(expectedMac,suppliedMac)) fail('HEADER_AUTHENTICATION_FAILED');
      const consumed = await client.query(
        `INSERT INTO agate.agate_node_nonces (tenant_id,node_id,nonce,header_timestamp,consumed_at)
         VALUES (current_setting('app.tenant_id',true),$1,$2,to_timestamp($3),NOW()) ON CONFLICT (tenant_id,node_id,nonce) DO NOTHING RETURNING nonce`,
        [parsed.NODE,parsed.NONCE,timestamp]);
      if (consumed.rows.length !== 1) fail('REPLAY_DETECTED');
      await client.query(`UPDATE agate.agate_node_identities SET last_seen_at=NOW() WHERE tenant_id=current_setting('app.tenant_id',true) AND node_id=$1`,[parsed.NODE]);
      return record;
    });
    return { tenant_id: this.tenantId,node_id: identity.node_id,company_name: identity.company_name,solution_id: identity.solution_id,key_id: identity.key_id,timestamp,nonce: parsed.NONCE };
  }
}

export const AGATE_IDENTITY_HEADER_LENGTH = HEADER_LENGTH;