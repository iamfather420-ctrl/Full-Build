import { createHash, createPublicKey, randomBytes } from "node:crypto";

export class BusinessNodeMeshUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "BusinessNodeMeshUnavailable"; }
}
export type BusinessNode = {
  id: string; node_number: number; state: string; assigned_email: string | null;
  device_id: string | null; device_label: string | null; public_key_sha256: string | null;
  invited_at: string | null; activated_at: string | null; last_seen_at: string | null;
};
async function database() {
  const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  if (!url) throw new BusinessNodeMeshUnavailable("Enterprise database credential is not configured.");
  const { neon } = await import("@neondatabase/serverless");
  return neon(url);
}
function digest(value: string) { return createHash("sha256").update(value, "utf8").digest("hex"); }
function admin(role: string) {
  if (!["OWNER", "ADMIN"].includes(role.toUpperCase())) throw new BusinessNodeMeshUnavailable("BUSINESS_ADMIN_AUTHORITY_REQUIRED");
}
function email(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("A recipient email is required.");
  const normalized = value.trim().toLowerCase();
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new TypeError("A valid recipient email is required.");
  return normalized;
}
function mapNode(row: Record<string, unknown>): BusinessNode {
  return { id:String(row.id), node_number:Number(row.node_number), state:String(row.state),
    assigned_email:row.assigned_email == null ? null : String(row.assigned_email),
    device_id:row.device_id == null ? null : String(row.device_id),
    device_label:row.device_label == null ? null : String(row.device_label),
    public_key_sha256:row.public_key_sha256 == null ? null : String(row.public_key_sha256),
    invited_at:row.invited_at == null ? null : new Date(String(row.invited_at)).toISOString(),
    activated_at:row.activated_at == null ? null : new Date(String(row.activated_at)).toISOString(),
    last_seen_at:row.last_seen_at == null ? null : new Date(String(row.last_seen_at)).toISOString() };
}
export async function listBusinessNodes(principal: {tenantId:string;role:string}) {
  admin(principal.role); const sql = await database();
  const rows = await sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${principal.tenantId}, true))
    SELECT n.* FROM solvex_enterprise.business_nodes n CROSS JOIN ctx
    WHERE n.tenant_id=ctx.tenant_id ORDER BY n.node_number`;
  return rows.map((r:Record<string,unknown>)=>mapNode(r));
}
export async function ensureFiveBusinessNodes(principal: {tenantId:string;userId:string;role:string}) {
  admin(principal.role); const sql=await database();
  await sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${principal.tenantId}, true))
    INSERT INTO solvex_enterprise.business_nodes(id,tenant_id,node_number,state,created_by)
    SELECT gen_random_uuid(),ctx.tenant_id,n,'AVAILABLE',${principal.userId}
    FROM ctx CROSS JOIN generate_series(1,5) n
    ON CONFLICT (tenant_id,node_number) DO NOTHING`;
  return listBusinessNodes(principal);
}
export async function inviteBusinessNode(principal:{tenantId:string;userId:string;role:string}, nodeNumber:number, recipient:unknown) {
  admin(principal.role);
  if (!Number.isInteger(nodeNumber)||nodeNumber<1||nodeNumber>5) throw new TypeError("Node number must be between 1 and 5.");
  const to=email(recipient); const token=randomBytes(32).toString("base64url"); const tokenHash=digest(token);
  const sql=await database();
  const rows=await sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${principal.tenantId}, true))
    UPDATE solvex_enterprise.business_nodes n SET state='INVITED',assigned_email=${to},
      invite_token_hash=${tokenHash},invite_expires_at=now()+interval '24 hours',
      invited_at=now(),device_id=NULL,device_label=NULL,public_key_sha256=NULL,activated_at=NULL,
      updated_at=now()
    FROM ctx WHERE n.tenant_id=ctx.tenant_id AND n.node_number=${nodeNumber}
      AND n.state IN ('AVAILABLE','INVITED','REVOKED')
    RETURNING n.id,n.node_number,n.state,n.assigned_email,n.invited_at`;
  if(rows.length!==1) throw new BusinessNodeMeshUnavailable("Node entitlement is missing, unavailable, or already active.");
  const origin=(process.env.AUTH_PUBLIC_ORIGIN||process.env.PUBLIC_ORIGIN||"").replace(/\/$/,"");
  if(!origin.startsWith("https://")) throw new BusinessNodeMeshUnavailable("HTTPS public origin is not configured.");
  return {node_id:String(rows[0].id),node_number:nodeNumber,email:to,token,enrollment_url:origin+"/api/enterprise/node-enroll?token="+encodeURIComponent(token),expires_in_seconds:86400};
}
export async function activateBusinessNode(input:{token:unknown;deviceId:unknown;deviceLabel:unknown;publicKey:unknown}) {
  const token=typeof input.token==="string"?input.token:"";
  const deviceId=typeof input.deviceId==="string"?input.deviceId.trim():"";
  const deviceLabel=typeof input.deviceLabel==="string"?input.deviceLabel.trim():"";
  const publicKey=typeof input.publicKey==="string"?input.publicKey.trim():"";
  if(token.length<32||token.length>256||deviceId.length<8||deviceId.length>200||deviceLabel.length<1||deviceLabel.length>120||publicKey.length<80||publicKey.length>4096) throw new TypeError("Valid enrollment token, device identity, label, and public key are required.");
  try {
    const parsed = createPublicKey(publicKey);
    if (parsed.asymmetricKeyType !== "ec" || parsed.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("unsupported key");
  } catch { throw new TypeError("A valid P-256 public key in PEM format is required."); }
  const sql=await database();
  const rows=await sql\`WITH candidate AS MATERIALIZED (
      SELECT tenant_id FROM solvex_enterprise.business_nodes
      WHERE invite_token_hash=\${digest(token)} AND state='INVITED' AND invite_expires_at>now()
      LIMIT 1
    ), ctx AS MATERIALIZED (
      SELECT set_config('app.tenant_id', tenant_id::text, true) AS tenant_id FROM candidate
    )
    UPDATE solvex_enterprise.business_nodes n SET state='ACTIVE',
      device_id=\${deviceId},device_label=\${deviceLabel},public_key_sha256=\${digest(publicKey)},
      public_key_pem=\${publicKey},activated_at=now(),last_seen_at=now(),
      invite_token_hash=NULL,invite_expires_at=NULL,updated_at=now()
    FROM candidate c,ctx WHERE n.tenant_id=c.tenant_id AND n.invite_token_hash=\${digest(token)}
      AND n.state='INVITED' AND n.invite_expires_at>now()
    RETURNING n.id,n.node_number\`;
  if(rows.length!==1) throw new BusinessNodeMeshUnavailable("Enrollment token is invalid, expired, or already consumed.");
  return {state:"NODE_ACTIVATED",node_id:String(rows[0].id),node_number:Number(rows[0].node_number),key_fingerprint_sha256:digest(publicKey)};
}
export async function revokeBusinessNode(principal:{tenantId:string;userId:string;role:string},nodeNumber:number) {
  admin(principal.role); if(!Number.isInteger(nodeNumber)||nodeNumber<1||nodeNumber>5) throw new TypeError("Node number must be between 1 and 5.");
  const sql=await database(); const rows=await sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id',${principal.tenantId},true))
    UPDATE solvex_enterprise.business_nodes n SET state='REVOKED',invite_token_hash=NULL,invite_expires_at=NULL,
      device_id=NULL,device_label=NULL,public_key_sha256=NULL,public_key_pem=NULL,revoked_at=now(),updated_at=now()
    FROM ctx WHERE n.tenant_id=ctx.tenant_id AND n.node_number=${nodeNumber}
      AND n.state IN ('ACTIVE','INVITED') RETURNING n.id,n.node_number,n.state`;
  if(rows.length!==1) throw new BusinessNodeMeshUnavailable("Node is not active or invited.");
  return {node_id:String(rows[0].id),node_number:nodeNumber,state:"REVOKED"};
}
