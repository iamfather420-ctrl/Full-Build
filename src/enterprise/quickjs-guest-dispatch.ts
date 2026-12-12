import { createHash, randomBytes, sign } from "node:crypto";

export interface QuickJsGuestDispatchClaims {
  iss: string;
  aud: string;
  scope: "guest:test:execute";
  tenant_id: string;
  session_id: string;
  run_id: string;
  product_id: string;
  source_tenant_id: string;
  artifact_sha256: string;
  artifact_object_key: string;
  artifact_format: "quickjs-function-body-v1";
  runtime_policy_sha256: string;
  nonce: string;
  iat: number;
  exp: number;
}

function required(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new Error(`QuickJS guest dispatch configuration missing: ${name}`);
  return value;
}
function uuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function canonical(value: Record<string, unknown>): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
  ));
}

/** Ed25519 JWT accepted only by the Neon QuickJS guest-preview function. */
export function createQuickJsGuestDispatchToken(input: {
  tenantId: string;
  sessionId: string;
  runId: string;
  productId: string;
  sourceTenantId: string;
  artifactSha256: string;
  artifactObjectKey: string;
  artifactFormat: string;
  runtimePolicySha256: string;
}): { token: string; claims: Readonly<QuickJsGuestDispatchClaims> } {
  if (!/^guest:[0-9a-f-]{36}$/i.test(input.tenantId)) throw new Error("Guest tenant identity is invalid.");
  if (!uuid(input.sessionId) || !uuid(input.runId) || !uuid(input.productId)) throw new Error("Guest session, run, or product identity is invalid.");
  if (!/^tenant:[A-Za-z0-9:_-]{1,120}$/.test(input.sourceTenantId)) throw new Error("Source artifact tenant identity is invalid.");
  if (!/^[a-f0-9]{64}$/.test(input.artifactSha256)) throw new Error("Guest artifact digest is invalid.");
  if (!/^[a-f0-9]{64}$/.test(input.runtimePolicySha256) ||
      input.runtimePolicySha256 !== required("SOLVEX_GUEST_RUNTIME_POLICY_SHA256")) {
    throw new Error("Guest runtime policy digest does not match the approved policy.");
  }
  if (input.artifactFormat !== "quickjs-function-body-v1") throw new Error("Guest artifact format is not supported.");
  const objectKey = input.artifactObjectKey;
  const sourcePrefix = `tenant-${createHash("sha256").update(input.sourceTenantId).digest("hex").slice(0, 32)}/jobs/`;
  if (typeof objectKey !== "string" || !objectKey.startsWith(sourcePrefix) ||
      objectKey.length > 1024 || objectKey.includes("..") || objectKey.includes("\\") || objectKey.startsWith("/")) {
    throw new Error("Guest artifact key is outside the approved source tenant namespace.");
  }

  const issuer = required("SOLVEX_GUEST_DISPATCH_ISSUER");
  const audience = required("SOLVEX_GUEST_DISPATCH_AUDIENCE");
  const kid = required("SOLVEX_GUEST_DISPATCH_KEY_ID");
  const privateKey = required("SOLVEX_GUEST_DISPATCH_PRIVATE_KEY");
  const now = Math.floor(Date.now() / 1000);
  const claims: QuickJsGuestDispatchClaims = {
    iss: issuer, aud: audience, scope: "guest:test:execute",
    tenant_id: input.tenantId, session_id: input.sessionId.toLowerCase(),
    run_id: input.runId.toLowerCase(), product_id: input.productId.toLowerCase(),
    source_tenant_id: input.sourceTenantId,
    artifact_sha256: input.artifactSha256,
    artifact_object_key: objectKey,
    artifact_format: "quickjs-function-body-v1",
    runtime_policy_sha256: input.runtimePolicySha256,
    nonce: randomBytes(32).toString("hex"),
    iat: now, exp: now + 120,
  };
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid }), "utf8").toString("base64url");
  const payload = Buffer.from(canonical(claims as unknown as Record<string, unknown>), "utf8").toString("base64url");
  const signature = sign(null, Buffer.from(`${header}.${payload}`, "utf8"), privateKey);
  if (signature.length !== 64) throw new Error("QuickJS guest dispatch signing key must be Ed25519.");
  return { token: `${header}.${payload}.${signature.toString("base64url")}`, claims: Object.freeze(claims) };
}
