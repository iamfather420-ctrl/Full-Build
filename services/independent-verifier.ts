import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import {
  assessEnterpriseVerificationInput,
  assessProblemSolution,
  enterpriseVerifierSigningStatus,
  issueEnterpriseVerifierIntegrityAttestation,
} from "../src/enterprise/independent-verifier.js";

const port = Number(process.env.PORT ?? 10002);
const verifierId = process.env.SOLVEX_VERIFIER_ID?.trim() ?? "";
const requestToken = process.env.SOLVEX_VERIFIER_REQUEST_TOKEN ?? "";

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 through 65535.");

function json(res: ServerResponse, status: number, value: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(value));
}

function configured(): boolean {
  // This service performs integrity assessment only. Verifier-profile
  // attestation is deliberately NOT_CONFIGURED until a custody-backed
  // profile is provisioned; it is not a prerequisite for this endpoint.
  return Boolean(verifierId && requestToken.length >= 32);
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
    if (size > 1024 * 1024 * 1024) throw new Error("Request exceeds 28 MiB.");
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
    return json(res, 200, {
      status: "READY_FOR_INTEGRITY_ASSESSMENT",
      service: "solvex-independent-verifier",
      verifier_id: verifierId,
      evidence_bundle_integrity_assessment: "AVAILABLE",
      problem_solution_assessment: "AVAILABLE",
      verifier_profile_attestation: "NOT_CONFIGURED",
      factual_verification: "NOT_CONFIGURED",
      signing: enterpriseVerifierSigningStatus(),
    });
  }
  if (req.method !== "POST" || (req.url !== "/verify" && req.url !== "/verify-evidence")) return json(res, 404, { state: "NOT_FOUND" });
  if (!configured()) return json(res, 503, { state: "VERIFIER_NOT_CONFIGURED" });
  if (!authorized(req)) return json(res, 401, { state: "VERIFIER_AUTHENTICATION_REQUIRED" });
  try {
    const input = await readBody(req);
    if (req.url === "/verify-evidence") {
      const assessment = assessEnterpriseVerificationInput(input, verifierId);
      const envelope = input && typeof input === "object" && !Array.isArray(input)
        ? input as Record<string, unknown> : {};
      const bundle = envelope.bundle && typeof envelope.bundle === "object" && !Array.isArray(envelope.bundle)
        ? envelope.bundle as Record<string, unknown> : {};
      const signedAttestationToken = assessment.state === "ASSESSMENT_COMPLETE" && assessment.integrity === "VERIFIED"
        ? issueEnterpriseVerifierIntegrityAttestation({
            bundle,
            evidenceBundleSha256: String(envelope.evidence_bundle_sha256 ?? ""),
            verifierId,
            assessment,
          })
        : null;
      return json(res, assessment.state === "ASSESSMENT_COMPLETE" ? 200 : 422, {
        assessment,
        signed_attestation_token: signedAttestationToken,
        signing_status: signedAttestationToken ? "ISSUED" : enterpriseVerifierSigningStatus(),
      });
    }
    const assessment = assessProblemSolution(input, verifierId);
    return json(res, assessment.state === "ASSESSMENT_COMPLETE" ? 200 : 422, assessment);
  } catch {
    return json(res, 400, { state: "VERIFIER_INPUT_REJECTED" });
  }
});

server.listen(port, "0.0.0.0", () => console.log(`independent verifier listening on ${port}; integrity assessment enabled; signing ${enterpriseVerifierSigningStatus()}`));
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
