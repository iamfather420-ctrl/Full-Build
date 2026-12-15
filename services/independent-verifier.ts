import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual, createPrivateKey, sign as signSignature, randomBytes } from "node:crypto";
import { assessEnterpriseVerificationInput, assessProblemSolution } from "../src/enterprise/independent-verifier.js";

const port = Number(process.env.PORT ?? 10002);
const verifierId = process.env.SOLVEX_VERIFIER_ID?.trim() ?? "";
const requestToken = process.env.SOLVEX_VERIFIER_REQUEST_TOKEN ?? "";
const signingIssuer = process.env.SOLVEX_VERIFIER_ISSUER?.trim() ?? process.env.SOLVEX_ENTERPRISE_VERIFIER_ISSUER?.trim() ?? "";
const signingAudience = process.env.SOLVEX_VERIFIER_AUDIENCE?.trim() ?? process.env.SOLVEX_ENTERPRISE_VERIFIER_AUDIENCE?.trim() ?? "";
const signingKid = process.env.SOLVEX_VERIFIER_SIGNING_KEY_ID?.trim() ?? "";
const signingProfile = process.env.SOLVEX_VERIFIER_PROFILE_DIGEST?.trim() ?? "";
const signingPrivateKeyPem = process.env.SOLVEX_VERIFIER_SIGNING_PRIVATE_KEY_PEM ?? "";

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 through 65535.");

function json(res: ServerResponse, status: number, value: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(value));
}

function signingConfigured(): boolean {
  if (!signingIssuer || !signingAudience || !signingKid ||
      !/^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i.test(signingProfile) ||
      !signingPrivateKeyPem.includes("BEGIN PRIVATE KEY")) return false;
  try { return createPrivateKey(signingPrivateKeyPem).asymmetricKeyType === "ed25519"; }
  catch { return false; }
}
function configured(): boolean { return Boolean(verifierId && requestToken.length >= 32); }
function issueAttestation(assessment: Record<string, unknown>, bundle: Record<string, unknown>): string | null {
  if (!signingConfigured() || assessment.integrity !== "VERIFIED" || assessment.state !== "ASSESSMENT_COMPLETE") return null;
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    v: 1, iss: signingIssuer, aud: signingAudience, sub: verifierId,
    scope: "enterprise:evidence:verify", tenant_id: String(bundle.tenant_id),
    job_id: String(bundle.job_id), worker_id: String(bundle.worker_id), verifier_id: verifierId,
    verifier_profile: signingProfile, source_sha256: String(bundle.source_sha256),
    evidence_bundle_sha256: String(assessment.evidence_bundle_sha256),
    verdict: "VERIFIED", nonce: randomBytes(32).toString("base64url"),
    iat: now, exp: now + 180, kid: signingKid,
  };
  const payload = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(claims).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))));
  const signature = signSignature(null, payload, createPrivateKey(signingPrivateKeyPem));
  return payload.toString("base64url") + "." + signature.toString("base64url");
}

function authorized(req: IncomingMessage): boolean {
  const supplied = (req.headers.authorization ?? "").startsWith("Bearer ")
    ? (req.headers.authorization ?? "").slice(7).trim() : "";
  const a = Buffer.from(supplied);
  const b = Buffer.from(requestToken);
  return configured() && a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.from(chunk);
    size += part.length;
    if (size > 28 * 1024 * 1024) throw new Error("Request exceeds 28 MiB.");
    chunks.push(part);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Request body is not valid JSON."); }
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/healthz") {
    if (!configured()) return json(res, 503, {
      status: "BLOCKED",
      service: "solvex-independent-verifier",
      reason: "VERIFIER_ID_OR_SERVICE_AUTH_NOT_CONFIGURED",
    });
    const signingReady = signingConfigured();
    return json(res, signingReady ? 200 : 503, {
      status: signingReady ? "READY_FOR_SIGNED_ATTESTATION" : "BLOCKED_SIGNING_NOT_CONFIGURED",
      service: "solvex-independent-verifier",
      verifier_id: verifierId,
      verifier_profile_attestation: signingReady ? "CONFIGURED" : "NOT_CONFIGURED",
      factual_verification: "NOT_CONFIGURED",
      signing: signingReady ? "ENABLED" : "DISABLED",
    });
  }
  if (req.method !== "POST" || (req.url !== "/verify" && req.url !== "/verify-evidence")) return json(res, 404, { state: "NOT_FOUND" });
  if (!configured()) return json(res, 503, { state: "VERIFIER_NOT_CONFIGURED" });
  if (!authorized(req)) return json(res, 401, { state: "VERIFIER_AUTHENTICATION_REQUIRED" });
  try {
    const input = await readBody(req);
    if (req.url === "/verify-evidence") {
      const assessment = assessEnterpriseVerificationInput(input, verifierId);
      const bundle = input && typeof input === "object" && "bundle" in input
        ? (input as { bundle: Record<string, unknown> }).bundle : {};
      const token = issueAttestation(assessment as unknown as Record<string, unknown>, bundle);
      return json(res, assessment.state === "ASSESSMENT_COMPLETE" ? 200 : 422, {
        assessment, signed_attestation_token: token,
        signing_status: token ? "ISSUED" : "NOT_CONFIGURED",
      });
    }
    const assessment = assessProblemSolution(input, verifierId);
    return json(res, assessment.state === "ASSESSMENT_COMPLETE" ? 200 : 422, assessment);
  } catch {
    return json(res, 400, { state: "VERIFIER_INPUT_REJECTED" });
  }
});

server.listen(port, "0.0.0.0", () => console.log(`independent verifier listening on ${port}; signing ${signingConfigured() ? "enabled" : "disabled"}`));
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
