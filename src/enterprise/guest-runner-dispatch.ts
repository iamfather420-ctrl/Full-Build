import { createHash, randomBytes, sign } from "node:crypto";

export interface GuestRunnerDispatchClaims {
  v: 1;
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
  input_fingerprint_key_sha256: string;
  sandbox_image: string;
  sandbox_policy_sha256: string;
  nonce: string;
  iat: number;
  exp: number;
  kid: string;
}

function required(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new Error(`Guest runner dispatch configuration missing: ${name}`);
  return value;
}
function uuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function serialize(claims: GuestRunnerDispatchClaims): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(claims).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
  ));
}

/** Called only after the control plane has validated a guest session and created its queued run. */
export function createGuestRunnerDispatchToken(input: {
  tenantId: string;
  sessionId: string;
  runId: string;
  productId: string;
  sourceTenantId: string;
  artifactSha256: string;
  artifactObjectKey: string;
  inputFingerprintKeySha256: string;
}): { token: string; claims: Readonly<GuestRunnerDispatchClaims> } {
  if (!input.tenantId.startsWith("guest:") || input.tenantId.length > 128) throw new Error("Guest tenant identity is invalid.");
  if (!uuid(input.sessionId) || !uuid(input.runId)) throw new Error("Guest session or run identity is invalid.");
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(input.productId)) throw new Error("Guest product identifier is invalid.");
  if (!/^[a-f0-9]{64}$/.test(input.artifactSha256)) throw new Error("Guest artifact digest is invalid.");
  if (!/^[a-f0-9]{64}$/.test(input.inputFingerprintKeySha256)) throw new Error("Guest input fingerprint key digest is invalid.");
  if (!/^tenant:[A-Za-z0-9:_-]{1,120}$/.test(input.sourceTenantId)) throw new Error("Source artifact tenant identity is invalid.");
  const objectKey = input.artifactObjectKey;
  const sourcePrefix = "tenant-" + createHash("sha256").update(input.sourceTenantId).digest("hex").slice(0, 32) + "/jobs/";
  if (!objectKey.startsWith(sourcePrefix) || objectKey.length > 1024 || objectKey.includes("..") || objectKey.includes("\\") || objectKey.startsWith("/") || !/\/jobs\/[0-9a-f-]{36}\/artifacts\//i.test(objectKey)) {
    throw new Error("Guest artifact key is outside the approved source tenant namespace.");
  }
  const image = required("SOLVEX_GUEST_SANDBOX_IMAGE");
  if (!/^\S+@sha256:[a-f0-9]{64}$/i.test(image)) throw new Error("Guest sandbox image must be immutable and digest-pinned.");
  const allowedImages = (process.env.SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES ?? image).split(",").map(x => x.trim()).filter(Boolean);
  if (!allowedImages.includes(image)) throw new Error("Guest sandbox image is not allowlisted.");
  const policy = (process.env.SOLVEX_GUEST_SANDBOX_POLICY_SHA256?.trim() || required("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256")).toLowerCase();
  const enterprisePolicy = process.env.SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256?.trim().toLowerCase();
  if (enterprisePolicy && enterprisePolicy !== policy) throw new Error("Guest and enterprise sandbox policy digests must match.");
  if (!/^[a-f0-9]{64}$/.test(policy)) throw new Error("Guest sandbox policy digest is invalid.");
  const issuer = process.env.SOLVEX_GUEST_RUNNER_ISSUER?.trim() || required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER");
  const audience = process.env.SOLVEX_GUEST_RUNNER_AUDIENCE?.trim() || required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE");
  const kid = process.env.SOLVEX_GUEST_RUNNER_KEY_ID?.trim() || required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID");
  const privateKey = process.env.SOLVEX_GUEST_RUNNER_PRIVATE_KEY?.trim() || required("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PRIVATE_KEY");
  const now = Math.floor(Date.now() / 1000);
  const claims: GuestRunnerDispatchClaims = {
    v: 1, iss: issuer, aud: audience, scope: "guest:test:execute",
    tenant_id: input.tenantId, session_id: input.sessionId.toLowerCase(),
    run_id: input.runId.toLowerCase(), product_id: input.productId,
    source_tenant_id: input.sourceTenantId,
    artifact_sha256: input.artifactSha256, artifact_object_key: objectKey,
    input_fingerprint_key_sha256: input.inputFingerprintKeySha256,
    sandbox_image: image, sandbox_policy_sha256: policy,
    nonce: randomBytes(32).toString("base64url"), iat: now, exp: now + 120, kid,
  };
  const payload = Buffer.from(serialize(claims), "utf8");
  const signature = sign(null, payload, privateKey);
  if (signature.length !== 64) throw new Error("Guest runner signing key must be Ed25519.");
  return { token: `${payload.toString("base64url")}.${signature.toString("base64url")}`, claims: Object.freeze(claims) };
}
