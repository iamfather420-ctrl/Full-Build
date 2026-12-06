import { createServer } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";

const port = Number(process.env.PORT ?? 10000);
const kineticBase = process.env.SOLVEX_KINETIC_URL?.trim() ?? "";
const intakeToken = process.env.SOLVEX_INTAKE_TOKEN ?? "";
const MAX_BODY_BYTES = 64 * 1024;

function json(res, status, value) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(value));
}

function authorized(req) {
  if (intakeToken.length < 32) return false;
  const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
  const expectedBytes = Buffer.from(intakeToken);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length === suppliedBytes.length &&
    timingSafeEqual(expectedBytes, suppliedBytes);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("REQUEST_TOO_LARGE"), { status: 413 });
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("INVALID_JSON"), { status: 400 });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Object.assign(new Error("JSON_OBJECT_REQUIRED"), { status: 400 });
  }
  const title = typeof value.title === "string" ? value.title.trim() : "";
  const description = typeof value.description === "string" ? value.description.trim() : "";
  if (!title || !description) {
    throw Object.assign(new Error("TITLE_AND_DESCRIPTION_REQUIRED"), { status: 400 });
  }
  if (title.length > 300 || description.length > 12000) {
    throw Object.assign(new Error("PROBLEM_INPUT_TOO_LARGE"), { status: 413 });
  }
  return { ...value, title, description };
}

const server = createServer(async (req, res) => {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  if (req.method === "GET" && pathname === "/health") {
    return json(res, 200, {
      service: "solvex-universal-intake",
      status: "IDLE",
      engineConfigured: Boolean(kineticBase),
      intakeAuthorizationConfigured: intakeToken.length >= 32,
      automaticSubmissionOnStartup: false,
    });
  }
  if (req.method !== "POST" || pathname !== "/submit") {
    return json(res, 404, { state: "NOT_FOUND" });
  }
  if (!authorized(req)) {
    return json(res, intakeToken.length >= 32 ? 401 : 503, {
      state: intakeToken.length >= 32 ? "AUTHENTICATION_REQUIRED" : "INTAKE_AUTH_NOT_CONFIGURED",
      submitted: false,
    });
  }
  if (!kineticBase) {
    return json(res, 503, { state: "KINETIC_ENGINE_NOT_CONFIGURED", submitted: false });
  }
  if (!/^https:\/\//i.test(kineticBase)) {
    return json(res, 503, { state: "KINETIC_ENGINE_URL_REFUSED", submitted: false });
  }
  if (!String(req.headers["content-type"] ?? "").toLowerCase().includes("application/json")) {
    return json(res, 415, { state: "APPLICATION_JSON_REQUIRED", submitted: false });
  }

  let submission;
  try {
    submission = await readJson(req);
  } catch (error) {
    return json(res, error.status ?? 400, { state: error.message ?? "INVALID_REQUEST", submitted: false });
  }

  const intakeId = randomUUID();
  try {
    const response = await fetch(new URL("/kinetic/problems", kineticBase), {
      method: "POST",
      headers: { "content-type": "application/json", "accept": "application/json" },
      body: JSON.stringify(submission),
      signal: AbortSignal.timeout(240000),
    });
    const raw = await response.text();
    let result;
    try { result = JSON.parse(raw); }
    catch { result = { responseText: raw.slice(0, 8000) }; }
    return json(res, response.status, {
      intakeId,
      submitted: response.ok,
      engineHttpStatus: response.status,
      engineResult: result,
    });
  } catch {
    return json(res, 502, {
      intakeId,
      submitted: false,
      state: "KINETIC_ENGINE_UNREACHABLE",
    });
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log("SOLVEX_UNIVERSAL_INTAKE_READY");
});
