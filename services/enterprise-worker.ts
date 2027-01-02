import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { initializeDockerSandbox, validateDockerSandboxConfig } from "../src/enterprise/docker-sandbox-config.js";
import { authorizeEnterpriseDispatch, buildEnterpriseSoftwareArtifactForCompletedJob, dispatchEnterpriseSolutionJob, enterpriseWorkerConfigured, enterpriseWorkerTrustGaps, probeEnterpriseWorkerDatabases, startJobMaintenanceLoop, workerAuthorityBodyRejected, workerRequestJobIdMatches } from "../src/enterprise/worker.js";

const port = Number(process.env.PORT ?? 10001);
// Materialize Docker TLS certs (Render secret files / PEM env) + validate.
// Degraded, never crash: Stage 6 BLOCKED with exact blocker until ready.
const dockerSandboxBoot = initializeDockerSandbox();
// Lease reaper + Stage 22 reconciler (0045). Degraded-never-crash.
startJobMaintenanceLoop();
const workerId = process.env.SOLVEX_ENTERPRISE_WORKER_ID?.trim() ?? "";
const workerProfile = process.env.SOLVEX_ENTERPRISE_WORKER_PROFILE?.trim() ?? "";

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 through 65535.");

function json(res: ServerResponse, status: number, value: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(value));
}

function configured(): boolean {
  return enterpriseWorkerConfigured() && Boolean(process.env.SOLVEX_KINETIC_URL?.trim()) && workerId.length > 0 && /^\S+@sha256:[a-f0-9]{64}$/i.test(workerProfile);
}

function trustGaps(): string[] {
  const gaps = enterpriseWorkerTrustGaps();
  if (!process.env.SOLVEX_KINETIC_URL?.trim()) gaps.push("SOLVEX_KINETIC_URL");
  if (workerId.length === 0) gaps.push("SOLVEX_ENTERPRISE_WORKER_ID");
  if (!/^\S+@sha256:[a-f0-9]{64}$/i.test(workerProfile)) gaps.push("SOLVEX_ENTERPRISE_WORKER_PROFILE");
  return gaps;
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.from(chunk);
    size += part.length;
    if (size > 64 * 1024) throw new Error("Request body exceeds 64 KiB.");
    chunks.push(part);
  }
  if (chunks.length === 0) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Request body is not valid JSON."); }
}

function bearer(req: IncomingMessage): string {
  const value = req.headers.authorization ?? "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

const server = createServer(async (req, res) => {
  let failureStage = "REQUEST_ROUTING";
  let dispatchedJobId: string | undefined;
  try {
    if (req.method === "GET" && req.url === "/livez") {
      return json(res, 200, { status: "alive", service: "enterprise-worker" });
    }
    if (req.method === "GET" && req.url === "/healthz") {
      const sandbox = validateDockerSandboxConfig(process.env, dockerSandboxBoot.certSource);
      const sandboxStatus = { status: sandbox.ready ? "ready" : "blocked", blocker: sandbox.blocker, missing: sandbox.missing };
      if (!configured()) return json(res, 503, { status: "blocked", reason: "WORKER_IDENTITY_OR_DISPATCH_TRUST_UNAVAILABLE", missing: trustGaps(), sandbox: sandboxStatus });
      const databaseReadiness = await probeEnterpriseWorkerDatabases();
      if (!databaseReadiness.ready) {
        return json(res, 503, {
          status: "blocked",
          reason: databaseReadiness.reason,
          missing: databaseReadiness.missing,
        });
      }
      return json(res, 200, { status: "configured", readiness: "LIVE_DATABASE_VERIFIED", service: "enterprise-worker", worker_id: workerId, worker_profile: workerProfile, sandbox: sandboxStatus });
    }
    if (req.method !== "POST" || !["/execute", "/build-artifact"].includes(req.url ?? "")) return json(res, 404, { state: "NOT_FOUND" });
    failureStage = "WORKER_CONFIGURATION";
    if (!configured()) return json(res, 503, { state: "WORKER_NOT_CONFIGURED", missing: trustGaps() });
    failureStage = "DISPATCH_TOKEN_PRESENCE";
    const token = bearer(req);
    if (!token) return json(res, 401, { state: "WORKER_AUTHENTICATION_REQUIRED" });
    failureStage = "REQUEST_BODY_VALIDATION";
    const requestBody = await body(req);
    if (workerAuthorityBodyRejected(requestBody)) return json(res, 400, { state: "WORKER_AUTHORITY_REJECTED" });
    failureStage = "SIGNED_DISPATCH_VERIFICATION";
    const dispatch = await authorizeEnterpriseDispatch(token);
    dispatchedJobId = dispatch.claims.job_id;
    failureStage = "JOB_TARGET_BINDING";
    if (!workerRequestJobIdMatches(requestBody, dispatch.claims.job_id)) {
      return json(res, 403, { state: "WORKER_JOB_MISMATCH" });
    }
    failureStage = "WORKER_IDENTITY_BINDING";
    if (dispatch.claims.worker_id !== workerId || dispatch.claims.worker_profile !== workerProfile) {
      return json(res, 403, { state: "WORKER_IDENTITY_MISMATCH" });
    }
    if (req.url === "/execute") {
      if (dispatch.claims.scope !== "enterprise:job:execute") return json(res, 403, { state: "WORKER_DISPATCH_SCOPE_MISMATCH" });
      failureStage = "21_STAGE_PIPELINE_EXECUTION";
      const result = await dispatchEnterpriseSolutionJob(dispatch, { alreadyStarted: true });
      return json(res, 200, result as unknown as Record<string, unknown>);
    }
    if (dispatch.claims.scope !== "enterprise:job:artifact-build") return json(res, 403, { state: "WORKER_DISPATCH_SCOPE_MISMATCH" });
    failureStage = "POST_PIPELINE_ANDROID_ARTIFACT_BUILD";
    const result = await buildEnterpriseSoftwareArtifactForCompletedJob(dispatch);
    return json(res, 200, result as unknown as Record<string, unknown>);
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : "Unknown worker execution error";
    const safeMessage = rawMessage
      .replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted database URL]")
      .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
      .slice(0, 320);
    console.error("[SOLVEX-ENTERPRISE-WORKER] execution blocked", {
      failure_stage: failureStage,
      job_id: dispatchedJobId ?? null,
      error_name: error instanceof Error ? error.name : "UnknownError",
      error_message: safeMessage,
    });
    return json(res, 503, { state: "WORKER_EXECUTION_BLOCKED", failure_stage: failureStage });
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`enterprise worker listening on ${port}`);
  void probeEnterpriseWorkerDatabases().then(readiness => {
    console.log("[SOLVEX-ENTERPRISE-WORKER] startup database readiness", {
      status: readiness.ready ? "ready" : "blocked",
      reason: readiness.reason,
      missing: readiness.missing,
    });
  });
});
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
