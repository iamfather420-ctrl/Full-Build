import { createHash, createPublicKey, createSign, createVerify, randomBytes, timingSafeEqual } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";

export class BusinessNodeMeshUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "BusinessNodeMeshUnavailable"; }
}
export type BusinessNode = {
  id: string; node_number: number; company_name: string | null; solution_id: string | null; state: string; assigned_email: string | null;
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
export function nodesShareCompanySolution(
  left: { company_name: string | null; solution_id: string | null },
  right: { company_name: string | null; solution_id: string | null },
): boolean {
  const leftUnbound = left.company_name === null && left.solution_id === null;
  const rightUnbound = right.company_name === null && right.solution_id === null;
  if (leftUnbound || rightUnbound) return leftUnbound && rightUnbound;
  return Boolean(left.company_name && left.solution_id &&
    right.company_name === left.company_name && right.solution_id === left.solution_id);
}
function mapNode(row: Record<string, unknown>): BusinessNode {
  return { id:String(row.id), node_number:Number(row.node_number), company_name:row.company_name == null ? null : String(row.company_name), solution_id:row.solution_id == null ? null : String(row.solution_id), state:String(row.state),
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
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id)
    SELECT n.* FROM solvex_enterprise.business_nodes n CROSS JOIN ctx
    WHERE n.tenant_id=ctx.tenant_id::uuid ORDER BY n.node_number`);
  return rows.map((r:Record<string,unknown>)=>mapNode(r));
}
export async function inviteBusinessNode(principal:{tenantId:string;userId:string;role:string}, nodeNumber:number, recipient:unknown) {
  admin(principal.role);
  if (!Number.isSafeInteger(nodeNumber)||nodeNumber<1||nodeNumber>999999) throw new TypeError("Node number must be between 1 and 999999.");
  const to=email(recipient); const token=`${principal.tenantId}.${randomBytes(32).toString("base64url")}`; const tokenHash=digest(token);
  const sql=await database();
  const rows=await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id)
    UPDATE solvex_enterprise.business_nodes n SET state='INVITED',assigned_email=${to},
      invite_token_hash=${tokenHash},invite_expires_at=now()+interval '24 hours',
      invited_at=now(),device_id=NULL,device_label=NULL,public_key_sha256=NULL,activated_at=NULL,
      updated_at=now()
    FROM ctx WHERE n.tenant_id=ctx.tenant_id::uuid AND n.node_number=${nodeNumber}
      AND n.state IN ('AVAILABLE','INVITED','REVOKED')
    RETURNING n.id,n.node_number,n.state,n.assigned_email,n.invited_at`);
  if(rows.length!==1) throw new BusinessNodeMeshUnavailable("Node entitlement is missing, unavailable, or already active.");
  const origin=(process.env.AUTH_PUBLIC_ORIGIN||process.env.PUBLIC_ORIGIN||"").replace(/\/$/,"");
  if(!origin.startsWith("https://")) throw new BusinessNodeMeshUnavailable("HTTPS public origin is not configured.");
  return {node_id:String(rows[0].id),node_number:nodeNumber,email:to,token,enrollment_url:origin+"/api/enterprise/node-enroll?token="+encodeURIComponent(token),expires_in_seconds:86400};
}
export async function activateBusinessNode(input:{token:unknown;deviceId:unknown;deviceLabel:unknown;publicKey:unknown}) {
  const token=typeof input.token==="string"?input.token:"";
  const tokenParts=token.split(".");
  const tenantId=tokenParts.length===2?tokenParts[0]:"";
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) throw new TypeError("A valid tenant-bound enrollment token is required.");
  const deviceId=typeof input.deviceId==="string"?input.deviceId.trim():"";
  const deviceLabel=typeof input.deviceLabel==="string"?input.deviceLabel.trim():"";
  const publicKey=typeof input.publicKey==="string"?input.publicKey.trim():"";
  if(token.length<32||token.length>256||deviceId.length<8||deviceId.length>200||deviceLabel.length<1||deviceLabel.length>120||publicKey.length<80||publicKey.length>4096) throw new TypeError("Valid enrollment token, device identity, label, and public key are required.");
  try {
    const parsed = createPublicKey(publicKey);
    if (parsed.asymmetricKeyType !== "ec" || parsed.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("unsupported key");
  } catch { throw new TypeError("A valid P-256 public key in PEM format is required."); }
  const sql=await database();
  const rows=await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${tenantId}, true) AS tenant_id)
    UPDATE solvex_enterprise.business_nodes n SET state='ACTIVE',
      device_id=${deviceId},device_label=${deviceLabel},public_key_sha256=${digest(publicKey)},
      public_key_pem=${publicKey},activated_at=now(),last_seen_at=now(),
      invite_token_hash=NULL,invite_expires_at=NULL,updated_at=now()
    FROM ctx WHERE n.tenant_id=ctx.tenant_id::uuid AND n.invite_token_hash=${digest(token)}
      AND n.state='INVITED' AND n.invite_expires_at>now()
    RETURNING n.id,n.node_number`);
  if(rows.length!==1) throw new BusinessNodeMeshUnavailable("Enrollment token is invalid, expired, or already consumed.");
  return {state:"NODE_ACTIVATED",tenant_id:tenantId,node_id:String(rows[0].id),node_number:Number(rows[0].node_number),key_fingerprint_sha256:digest(publicKey)};
}
export async function revokeBusinessNode(principal:{tenantId:string;userId:string;role:string},nodeNumber:number) {
  admin(principal.role); if(!Number.isSafeInteger(nodeNumber)||nodeNumber<1||nodeNumber>999999) throw new TypeError("Node number must be between 1 and 999999.");
  const sql=await database(); const rows=await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id',${principal.tenantId},true) AS tenant_id)
    UPDATE solvex_enterprise.business_nodes n SET state='REVOKED',invite_token_hash=NULL,invite_expires_at=NULL,
      device_id=NULL,device_label=NULL,public_key_sha256=NULL,public_key_pem=NULL,revoked_at=now(),updated_at=now()
    FROM ctx WHERE n.tenant_id=ctx.tenant_id::uuid AND n.node_number=${nodeNumber}
      AND n.state IN ('ACTIVE','INVITED') RETURNING n.id,n.node_number,n.state`);
  if(rows.length!==1) throw new BusinessNodeMeshUnavailable("Node is not active or invited.");
  return {node_id:String(rows[0].id),node_number:nodeNumber,state:"REVOKED"};
}

export function parseNodesAllowed(value: unknown): number {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 1 && value <= 999999 ? value : Number.NaN;
  if (typeof value !== "string") return Number.NaN;
  const normalized = value.trim();
  if (!/^[0-9]{1,6}$/.test(normalized)) return Number.NaN;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 999999 ? parsed : Number.NaN;
}

export function decideNodeIssuance(entitlement: { status: string; nodesAllowed: number; alreadyIssued: boolean } | null): { issue: boolean; reason: string; nodes: number } {
  if (!entitlement) return { issue: false, reason: "SOFTWARE_PURCHASE_ENTITLEMENT_NOT_FOUND", nodes: 0 };
  if (entitlement.status !== "VERIFIED") return { issue: false, reason: "SOFTWARE_PURCHASE_NOT_VERIFIED", nodes: 0 };
  if (!Number.isSafeInteger(entitlement.nodesAllowed) || entitlement.nodesAllowed < 1 || entitlement.nodesAllowed > 999999) return { issue: false, reason: "ENTITLEMENT_NODE_COUNT_INVALID", nodes: 0 };
  if (entitlement.alreadyIssued) return { issue: false, reason: "NODE_PACK_ALREADY_ISSUED", nodes: 0 };
  return { issue: true, reason: "VERIFIED_PURCHASE_ENTITLEMENT", nodes: entitlement.nodesAllowed };
}

export function heartbeatPayload(tenantId: string, nodeId: string, issuedAt: string): string {
  return `SOLVEX_NODE_HEARTBEAT_V1\n${tenantId}\n${nodeId}\n${issuedAt}`;
}

export function messagePayload(tenantId: string, messageId: string, issuedAt: string, fromNode: number, toNode: number, body: string): string {
  return `SOLVEX_NODE_MESSAGE_V1\n${tenantId}\n${messageId}\n${issuedAt}\n${fromNode}\n${toNode}\n${digest(body)}`;
}
export function inboxPayload(tenantId: string, nodeId: string, issuedAt: string): string {
  return `SOLVEX_NODE_INBOX_V1\n${tenantId}\n${nodeId}\n${issuedAt}`;
}

export function signNodePayload(privateKeyPem: string, payload: string): string {
  const signer = createSign("SHA256");
  signer.update(payload);
  signer.end();
  return signer.sign({ key: privateKeyPem, dsaEncoding: "ieee-p1363" }).toString("base64url");
}

export function verifyNodeSignature(publicKeyPem: string, payload: string, signature: string): boolean {
  try {
    const parsed = createPublicKey(publicKeyPem);
    if (parsed.asymmetricKeyType !== "ec" || parsed.asymmetricKeyDetails?.namedCurve !== "prime256v1") return false;
    const verifier = createVerify("SHA256");
    verifier.update(payload);
    verifier.end();
    return verifier.verify({ key: parsed, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

export function assessMesh(
  nodes: Array<{ node_number: number; state: string; last_seen_at: string | null }>,
  nowMs: number,
  deliveredMessages: number,
  requiredNodeCount = 5,
  controlNodeNumber = 1,
): {
  state: "CONTROL_READY" | "CONTROL_NODE_NOT_ACTIVE" | "HEARTBEATS_STALE" | "MESH_INCOMPLETE";
  controlNode: number | null;
  authenticatedMessages: number;
  meshExecuted: false;
} {
  if (!Number.isSafeInteger(requiredNodeCount) || requiredNodeCount < 1 || requiredNodeCount > 999999 ||
      !Number.isSafeInteger(controlNodeNumber) || controlNodeNumber < 1 || controlNodeNumber > 999999) {
    return { state: "MESH_INCOMPLETE", controlNode: null, authenticatedMessages: deliveredMessages, meshExecuted: false };
  }
  const control = nodes.find((node) => node.node_number === controlNodeNumber && node.state === "ACTIVE");
  if (!control) return { state: "CONTROL_NODE_NOT_ACTIVE", controlNode: null, authenticatedMessages: deliveredMessages, meshExecuted: false };
  const fresh = nodes.filter((node) => {
    if (node.state !== "ACTIVE" || !node.last_seen_at) return false;
    const age = nowMs - Date.parse(node.last_seen_at);
    return Number.isFinite(age) && age >= 0 && age <= 60_000;
  });
  const activeNodeNumbers = new Set(fresh.map((node) => node.node_number));
  if (!activeNodeNumbers.has(controlNodeNumber)) {
    return { state: "HEARTBEATS_STALE", controlNode: controlNodeNumber, authenticatedMessages: deliveredMessages, meshExecuted: false };
  }
  const expectedNodeNumbers = nodes.map((node) => node.node_number);
  if (expectedNodeNumbers.length !== requiredNodeCount ||
      expectedNodeNumbers.some((number) => !activeNodeNumbers.has(number))) {
    return { state: "MESH_INCOMPLETE", controlNode: controlNodeNumber, authenticatedMessages: deliveredMessages, meshExecuted: false };
  }
  if (deliveredMessages < Math.max(0, requiredNodeCount - 1)) {
    return { state: "MESH_INCOMPLETE", controlNode: controlNodeNumber, authenticatedMessages: deliveredMessages, meshExecuted: false };
  }
  return { state: "CONTROL_READY", controlNode: controlNodeNumber, authenticatedMessages: deliveredMessages, meshExecuted: false };
}

export function auditRecord(previous: string | null, eventType: string, event: unknown): { eventSha256: string; previousSha256: string | null; recordSha256: string } {
  const eventSha256 = digest(`${eventType}\n${JSON.stringify(event)}`);
  const previousSha256 = previous;
  return { eventSha256, previousSha256, recordSha256: digest(`${previousSha256 ?? ""}\n${eventSha256}`) };
}

export async function recordVerifiedSoftwarePurchase(input: {
  verifierToken: unknown; tenantId: unknown; purchaseId: unknown; companyName: unknown; solutionId: unknown; nodesAllowed: unknown;
  verificationSource: unknown; evidenceSha256: unknown; verifiedBy: unknown;
}) {
  const expected = process.env.SOLVEX_PURCHASE_VERIFIER_TOKEN ?? "";
  const supplied = typeof input.verifierToken === "string" ? input.verifierToken : "";
  if (expected.length < 32 || supplied.length !== expected.length ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
    throw new BusinessNodeMeshUnavailable("PURCHASE_VERIFIER_NOT_CONFIGURED_OR_AUTHENTICATED");
  }
  const tenantId = typeof input.tenantId === "string" ? input.tenantId.trim() : "";
  const purchaseId = typeof input.purchaseId === "string" ? input.purchaseId.trim() : "";
  const verificationSource = typeof input.verificationSource === "string" ? input.verificationSource.trim() : "";
  const evidenceSha256 = typeof input.evidenceSha256 === "string" ? input.evidenceSha256.trim().toLowerCase() : "";
  const verifiedBy = typeof input.verifiedBy === "string" ? input.verifiedBy.trim() : "";
  const companyName = typeof input.companyName === "string" ? input.companyName.trim() : "";
  const solutionId = typeof input.solutionId === "string" ? input.solutionId.trim() : "";
  const nodesAllowed = parseNodesAllowed(input.nodesAllowed);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId) ||
      purchaseId.length < 1 || purchaseId.length > 200 ||
      !/^[a-zA-Z0-9._:-]{1,80}$/.test(verificationSource) ||
      !/^[0-9a-f]{64}$/.test(evidenceSha256) ||
      verifiedBy.length < 1 || verifiedBy.length > 200 ||
      !/^[A-Za-z0-9][A-Za-z0-9 .,&'()_+-]{0,79}$/.test(companyName) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(solutionId) ||
      !Number.isSafeInteger(nodesAllowed) || nodesAllowed < 1 || nodesAllowed > 999999) {
    throw new TypeError("A tenant, purchase reference, trusted verification source, evidence SHA-256, and verifier identity are required.");
  }
  const sql = await database();
  const event = { purchaseId, companyName, solutionId, nodesAllowed, verificationSource, evidenceSha256, verifiedBy };
  const eventSha256 = digest(`PURCHASE_ENTITLEMENT_VERIFIED\n${JSON.stringify(event)}`);
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${tenantId}, true) AS tenant_id)
    SELECT solvex_enterprise.record_verified_software_purchase(
      ctx.tenant_id::uuid, ${purchaseId}, ${companyName}, ${solutionId}, ${nodesAllowed}, ${verificationSource}, ${evidenceSha256}, ${verifiedBy}, ${eventSha256}
    ) AS recorded FROM ctx`);
  if (rows[0]?.recorded !== true) throw new BusinessNodeMeshUnavailable("PURCHASE_ENTITLEMENT_ALREADY_EXISTS_OR_NOT_RECORDED");
  return { state: "VERIFIED_PURCHASE_ENTITLEMENT_RECORDED", purchase_id: purchaseId, company_name: companyName, solution_id: solutionId, nodes_allowed: nodesAllowed, nodes_issued: false };
}

export function nodeNumbersForPack(firstNode: number, count: number): number[] {
  if (!Number.isSafeInteger(firstNode) || firstNode < 1 ||
      !Number.isSafeInteger(count) || count < 1 || count > 999999 ||
      firstNode + count - 1 > 999999) {
    throw new BusinessNodeMeshUnavailable("NODE_ENTITLEMENT_ISSUANCE_RANGE_INVALID");
  }
  return Array.from({ length: count }, (_, index) => firstNode + index);
}

export async function issueNodePack(principal: { tenantId: string; userId: string; role: string }) {
  admin(principal.role);
  const sql = await database();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id)
    SELECT e.purchase_id, e.status, e.nodes_allowed, e.nodes_issued, e.company_name, e.solution_id
    FROM solvex_enterprise.software_purchase_entitlements e CROSS JOIN ctx
    WHERE e.tenant_id::text = ctx.tenant_id AND e.status = 'VERIFIED' AND e.nodes_issued = false
      AND e.company_name IS NOT NULL AND e.solution_id IS NOT NULL
    ORDER BY e.verified_at LIMIT 1`);
  const row = rows[0] as { purchase_id?: string; status?: string; nodes_allowed?: number; nodes_issued?: boolean; company_name?: string; solution_id?: string } | undefined;
  const decision = decideNodeIssuance(row ? { status: String(row.status), nodesAllowed: Number(row.nodes_allowed), alreadyIssued: row.nodes_issued === true } : null);
  if (!decision.issue || !row?.purchase_id) throw new BusinessNodeMeshUnavailable(decision.reason);
  if (!row.company_name || !row.solution_id) throw new BusinessNodeMeshUnavailable("PURCHASE_ENTITLEMENT_COMPANY_OR_SOLUTION_BINDING_MISSING");
  const event = { purchaseId: String(row.purchase_id), companyName: String(row.company_name), solutionId: String(row.solution_id), nodes: decision.nodes };
  const eventSha256 = digest(`NODE_PACK_ISSUED\n${JSON.stringify(event)}`);
  const claimed = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id)
    SELECT solvex_enterprise.claim_business_node_purchase_with_range(ctx.tenant_id::uuid, ${String(row.purchase_id)}, ${eventSha256}) AS first_node FROM ctx`);
  const firstNode = Number(claimed[0]?.first_node ?? 0);
  if (firstNode === 0) throw new BusinessNodeMeshUnavailable("NODE_PACK_ALREADY_ISSUED");
  const nodeNumbers = nodeNumbersForPack(firstNode, decision.nodes);
  return { state: "NODE_ENTITLEMENT_ISSUED", purchase_id: String(row.purchase_id), company_name: String(row.company_name), solution_id: String(row.solution_id), nodes_issued: decision.nodes, node_numbers: nodeNumbers, payments_enabled: false };
}

export async function acceptNodeHeartbeat(input: { tenantId: string; nodeId: string; issuedAt: string; signature: string }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.tenantId) || !/^[0-9a-f-]{36}$/i.test(input.nodeId)) throw new TypeError("A node id is required.");
  const issuedMs = Date.parse(input.issuedAt);
  if (!Number.isFinite(issuedMs) || Math.abs(Date.now() - issuedMs) > 60_000) throw new BusinessNodeMeshUnavailable("HEARTBEAT_STALE");
  const payload = heartbeatPayload(input.tenantId, input.nodeId, input.issuedAt);
  const sql = await database();
  const found = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id)
    SELECT n.tenant_id, n.public_key_pem FROM solvex_enterprise.business_nodes n CROSS JOIN ctx
    WHERE n.tenant_id=ctx.tenant_id::uuid AND n.id = ${input.nodeId}::uuid AND n.state = 'ACTIVE'`);
  const publicKey = found[0] ? String((found[0] as { public_key_pem?: string }).public_key_pem ?? "") : "";
  if (!publicKey || !verifyNodeSignature(publicKey, payload, input.signature)) throw new BusinessNodeMeshUnavailable("HEARTBEAT_SIGNATURE_REJECTED");
  const heartbeatSha = digest(payload);
  await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${(found[0] as { tenant_id: string }).tenant_id}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${(found[0] as { tenant_id: string }).tenant_id}::text, true) AS tenant_id)
    UPDATE solvex_enterprise.business_nodes n SET last_seen_at = now(), last_heartbeat_sha256 = ${heartbeatSha}, updated_at = now()
    FROM ctx WHERE n.tenant_id::text = ctx.tenant_id AND n.id = ${input.nodeId}::uuid AND n.state = 'ACTIVE'`);
  return { state: "HEARTBEAT_ACCEPTED", node_id: input.nodeId, mesh_executed: false };
}

export async function acceptNodeMessage(input: { tenantId: string; fromNodeId: string; messageId: string; issuedAt: string; toNodeNumber: number; body: string; signature: string }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i.test(input.tenantId) || !/^[0-9a-f-]{36}$/i.test(input.fromNodeId) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i.test(input.messageId) || !Number.isSafeInteger(input.toNodeNumber) || input.toNodeNumber < 1 || input.toNodeNumber > 999999) throw new TypeError("A tenant, sender, message id, and destination node are required.");
  const issuedMs = Date.parse(input.issuedAt);
  if (!Number.isFinite(issuedMs) || Math.abs(Date.now() - issuedMs) > 60_000) throw new BusinessNodeMeshUnavailable("MESSAGE_REQUEST_STALE");
  if (input.body.length < 1 || input.body.length > 4000) throw new TypeError("Message body must be 1 to 4000 characters.");
  const sql = await database();
  const found = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id)
    SELECT n.tenant_id, n.node_number, n.public_key_pem, n.company_name, n.solution_id
    FROM solvex_enterprise.business_nodes n CROSS JOIN ctx
    WHERE n.tenant_id=ctx.tenant_id::uuid AND n.id = ${input.fromNodeId}::uuid AND n.state = 'ACTIVE'`);
  const sender = found[0] as { tenant_id: string; node_number: number; public_key_pem: string; company_name: string | null; solution_id: string | null } | undefined;
  if (!sender) throw new BusinessNodeMeshUnavailable("SENDER_NODE_NOT_ACTIVE");
  const fromNode = Number(sender.node_number);
  const payload = messagePayload(input.tenantId, input.messageId, input.issuedAt, fromNode, input.toNodeNumber, input.body);
  if (fromNode === input.toNodeNumber || !verifyNodeSignature(String(sender.public_key_pem), payload, input.signature)) throw new BusinessNodeMeshUnavailable("MESSAGE_SIGNATURE_REJECTED");
  const destination = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${sender.tenant_id}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${sender.tenant_id}::text, true) AS tenant_id)
    SELECT n.node_number, n.company_name, n.solution_id
    FROM solvex_enterprise.business_nodes n CROSS JOIN ctx
    WHERE n.tenant_id::text = ctx.tenant_id AND n.node_number = ${input.toNodeNumber} AND n.state = 'ACTIVE'`);
  const destinationNode = destination[0] as { node_number: number; company_name: string | null; solution_id: string | null } | undefined;
  if (!destinationNode || !nodesShareCompanySolution(sender, destinationNode)) {
    throw new BusinessNodeMeshUnavailable("DESTINATION_NODE_NOT_ACTIVE_OR_OUTSIDE_LICENSE");
  }
  const bodySha = digest(input.body);
  const event = { messageId: input.messageId, issuedAt: input.issuedAt, from: fromNode, to: input.toNodeNumber, bodySha256: bodySha };
  const eventSha256 = digest(`NODE_MESSAGE_ACCEPTED\n${JSON.stringify(event)}`);
  const stored = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${sender.tenant_id}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${sender.tenant_id}::text, true) AS tenant_id)
    SELECT solvex_enterprise.record_business_node_message(
      ctx.tenant_id::uuid, ${input.messageId}::uuid, ${input.issuedAt}::timestamptz, ${fromNode}, ${input.toNodeNumber}, ${input.body}, ${bodySha}, ${input.signature}, ${eventSha256}
    ) AS recorded FROM ctx`);
  if (stored[0]?.recorded !== true) throw new BusinessNodeMeshUnavailable("NODE_MESSAGE_REPLAY_OR_NOT_RECORDED");
  return { state: "NODE_MESSAGE_ACCEPTED", message_id: input.messageId, from_node: fromNode, to_node: input.toNodeNumber, body_sha256: bodySha, mesh_executed: false };
}
export async function readNodeInbox(input: { tenantId: string; nodeId: string; issuedAt: string; signature: string }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.tenantId) ||
      !/^[0-9a-f-]{36}$/i.test(input.nodeId)) throw new TypeError("A tenant and enrolled node identity are required.");
  const issuedMs = Date.parse(input.issuedAt);
  if (!Number.isFinite(issuedMs) || Math.abs(Date.now() - issuedMs) > 60_000) throw new BusinessNodeMeshUnavailable("INBOX_REQUEST_STALE");
  const sql = await database();
  const found = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id)
    SELECT n.node_number, n.public_key_pem FROM solvex_enterprise.business_nodes n CROSS JOIN ctx
    WHERE n.tenant_id=ctx.tenant_id::uuid AND n.id=${input.nodeId}::uuid AND n.state='ACTIVE'`);
  const node = found[0] as { node_number: number; public_key_pem: string } | undefined;
  if (!node || !verifyNodeSignature(String(node.public_key_pem), inboxPayload(input.tenantId, input.nodeId, input.issuedAt), input.signature)) {
    throw new BusinessNodeMeshUnavailable("INBOX_SIGNATURE_REJECTED");
  }
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id)
    SELECT d.* FROM ctx CROSS JOIN LATERAL solvex_enterprise.deliver_business_node_inbox(ctx.tenant_id::uuid, ${Number(node.node_number)}) d`);
  return {
    state: "NODE_INBOX_DELIVERED",
    node_id: input.nodeId,
    node_number: Number(node.node_number),
    delivered_messages: rows.length,
    messages: rows.map((row: Record<string, unknown>) => ({
      id: String(row.id),
      from_node: Number(row.from_node),
      body: String(row.body),
      body_sha256: String(row.body_sha256),
      accepted_at: new Date(String(row.accepted_at)).toISOString(),
    })),
    mesh_executed: false,
  };
}

export async function readMeshControl(
  principal: { tenantId: string; role: string },
  companyName: string,
  solutionId: string,
) {
  admin(principal.role);
  if (!/^[A-Za-z0-9][A-Za-z0-9 .,&'()_+-]{0,79}$/.test(companyName) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(solutionId)) {
    throw new TypeError("A valid company name and solution id are required to inspect one licensed node mesh.");
  }
  const allNodes = await listBusinessNodes(principal);
  const nodes = allNodes.filter(node => node.company_name === companyName && node.solution_id === solutionId);
  if (nodes.length === 0) throw new BusinessNodeMeshUnavailable("COMPANY_SOLUTION_NODE_ENTITLEMENT_NOT_FOUND");
  const controlNodeNumber = nodes.reduce((minimum, node) => Math.min(minimum, node.node_number), Number.MAX_SAFE_INTEGER);
  const sql = await database();
  const counts = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`WITH ctx AS MATERIALIZED (SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id)
    SELECT COUNT(DISTINCT CASE WHEN m.from_node = ${controlNodeNumber} THEN m.to_node ELSE m.from_node END)::int AS messages
    FROM solvex_enterprise.business_node_messages m
    JOIN solvex_enterprise.business_nodes control
      ON control.tenant_id = m.tenant_id AND control.node_number = ${controlNodeNumber}
    JOIN solvex_enterprise.business_nodes peer
      ON peer.tenant_id = m.tenant_id
     AND peer.node_number = CASE WHEN m.from_node = ${controlNodeNumber} THEN m.to_node ELSE m.from_node END
    CROSS JOIN ctx
    WHERE m.tenant_id::text = ctx.tenant_id
      AND control.company_name = ${companyName} AND control.solution_id = ${solutionId}
      AND peer.company_name = ${companyName} AND peer.solution_id = ${solutionId}
      AND m.accepted_at >= now()-interval '60 seconds' AND m.delivered_at IS NOT NULL
      AND (${controlNodeNumber} = m.from_node OR ${controlNodeNumber} = m.to_node)`);
  const messages = Number((counts[0] as { messages?: number } | undefined)?.messages ?? 0);
  return {
    company_name: companyName,
    solution_id: solutionId,
    nodes,
    control: assessMesh(nodes, Date.now(), messages, nodes.length, controlNodeNumber),
    migration: process.env.SOLVEX_ENTERPRISE_DATABASE_URL ? "CONFIGURED_NOT_PROVEN_BY_THIS_CALL" : "NOT_CONFIGURED",
  };
}
