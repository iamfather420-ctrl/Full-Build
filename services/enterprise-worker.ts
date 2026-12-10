import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { authorizeEnterpriseDispatch, dispatchEnterpriseSolutionJob, enterpriseWorkerConfigured, enterpriseWorkerTrustGaps, workerAuthorityBodyRejected, workerRequestJobIdMatches } from "../src/enterprise/worker.js";

const port = Number(process.env.PORT ?? 10001);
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
  if ((process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN?.trim().length ?? 0) < 32) gaps.push("SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN");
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
  try {
    if (req.method === "GET" && req.url === "/healthz") {
      if (!configured()) return json(res, 503, { status: "blocked", reason: "WORKER_IDENTITY_OR_DISPATCH_TRUST_UNAVAILABLE", missing: trustGaps() });
      return json(res, 200, { status: "configured", readiness: "NOT_LIVE_VERIFIED", service: "enterprise-worker", worker_id: workerId, worker_profile: workerProfile });
    }
    if (req.method !== "POST" || req.url !== "/execute") return json(res, 404, { state: "NOT_FOUND" });
    if (!configured()) return json(res, 503, { state: "WORKER_NOT_CONFIGURED" });
    const token = bearer(req);
    if (!token) return json(res, 401, { state: "WORKER_AUTHENTICATION_REQUIRED" });
    const requestBody = await body(req);
    if (workerAuthorityBodyRejected(requestBody)) return json(res, 400, { state: "WORKER_AUTHORITY_REJECTED" });
    const dispatch = await authorizeEnterpriseDispatch(token);
    if (!workerRequestJobIdMatches(requestBody, dispatch.claims.job_id)) {
      return json(res, 403, { state: "WORKER_JOB_MISMATCH" });
    }
    if (dispatch.claims.worker_id !== workerId || dispatch.claims.worker_profile !== workerProfile) {
      return json(res, 403, { state: "WORKER_IDENTITY_MISMATCH" });
    }
    const result = await dispatchEnterpriseSolutionJob(dispatch);
    return json(res, 200, result as unknown as Record<string, unknown>);
  } catch {
    return json(res, 503, { state: "WORKER_EXECUTION_BLOCKED" });
  }
});

server.listen(port, "0.0.0.0", () => console.log(`enterprise worker listening on ${port}`));
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
