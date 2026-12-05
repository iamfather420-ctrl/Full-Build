import http from "node:http";

const kinetic = process.env.SOLVEX_KINETIC_URL;
const problem = {
  title: "xAI Colossus environmental noise and vibration management",
  category: "REGULATORY_COMPLIANCE",
  description: "Develop a site-specific operating solution and just-in-time software system for monitoring, diagnosing, mitigating, and documenting environmental noise and vibration associated with data-center power-generation equipment at xAI Colossus. The system must ingest calibrated acoustic sensor readings and vibration measurements; preserve calibration certificates, sensor locations, timestamps, sampling intervals, weather context, and equipment operating states; correlate readings with generator/turbine load, maintenance events, and mitigation-device states; distinguish measured telemetry from public reporting, allegations, assumptions, and hypotheses; evaluate only the permits, ordinances, and regulatory requirements applicable to the actual site and jurisdiction; create corrective-action workflows with owners, deadlines, escalation, and mitigation-effectiveness tracking; and maintain a tenant-scoped, tamper-evident evidence ledger with exportable audit records. Include five connected operational nodes for (1) sensor ingestion and calibration, (2) equipment-state correlation, (3) site-specific compliance rules, (4) mitigation and corrective-action orchestration, and (5) independent verification and audit evidence. Public reporting has described resident complaints about low-frequency rumble, noise, vibration, and other impacts, and reporting has described mitigation spending; litigation allegations are not adjudicated facts. Treat all such reporting as unverified context, not telemetry or proof. Do not invent sound levels, vibration amplitudes, exposure measurements, permit limits, violations, costs, or outcomes. Identify the exact site data, permits, calibrated instruments, chain-of-custody records, and independent measurements required before any factual compliance conclusion. Output a concrete solution, JIT software specification/artifact, node execution records, sandbox verifier results, evidence gaps, and explicit release status. No external equipment controls, regulatory filings, public claims, or production changes are authorized by this test.";

const state = { status: "STARTING", startedAt: new Date().toISOString(), completedAt: null, stages: [] };
let finalResult = null;

async function post(path) {
  const response = await fetch(new URL(path, kinetic), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(problem),
    signal: AbortSignal.timeout(240000)
  });
  const raw = await response.text();
  let result;
  try { result = JSON.parse(raw); } catch { result = { raw: raw.slice(0, 12000) }; }
  const stage = { path, httpStatus: response.status, ok: response.ok, result };
  state.stages.push(stage);
  console.log("SOLVEX_COLOSSUS_STAGE " + JSON.stringify(stage));
  if (!response.ok) throw new Error(path + " returned HTTP " + response.status);
  return result;
}

async function execute() {
  if (!kinetic) throw new Error("SOLVEX_KINETIC_URL is not configured");
  state.status = "RUNNING_REGULAR_ENGINE_AND_SANDBOX_VERIFIER";
  const engine = await post("/kinetic/problems");
  state.status = "RETURNING_TO_REGULAR_ENGINE_PROOF_TERMINAL";
  const proof = await post("/kinetic/proof-terminal");
  finalResult = {
    pipeline: "SOLVEX_COLOSSUS_FULL_ENGINE_EXECUTION",
    engineProblemId: engine.problemId ?? null,
    engineJobId: engine.jobId ?? null,
    remoteVerifier: engine.remoteVerifier ?? null,
    sandboxVerification: engine.sandboxVerification ?? null,
    catalogExecution: engine.catalogExecution ?? null,
    jitArtifact: engine.jitArtifact ?? engine.jit ?? null,
    proofTerminalStatus: proof.terminalStatus ?? null,
    proofTerminal: proof,
    releaseStatus: proof.releaseStatus ?? engine.releaseStatus ?? null
  };
  state.status = "COMPLETED_WITH_RESULT";
  state.completedAt = new Date().toISOString();
  console.log("SOLVEX_COLOSSUS_FINAL " + JSON.stringify(finalResult));
}

const server = http.createServer((req, res) => {
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  if (req.url === "/health") {
    res.writeHead(200).end(JSON.stringify({ service: "solvex-colossus-full-engine-pipeline", status: state.status }));
    return;
  }
  if (req.url === "/" || req.url === "/result") {
    res.writeHead(state.status === "COMPLETED_WITH_RESULT" ? 200 : state.status === "FAILED" ? 500 : 202);
    res.end(JSON.stringify({ ...state, finalResult }, null, 2));
    return;
  }
  res.writeHead(404).end(JSON.stringify({ error: "not_found" }));
});
server.listen(Number(process.env.PORT || 10000), "0.0.0.0", () => {
  console.log("SOLVEX_COLOSSUS_PIPELINE_SERVICE_READY");
  execute().catch(error => {
    state.status = "FAILED";
    state.error = String(error?.message || error);
    state.completedAt = new Date().toISOString();
    console.error("SOLVEX_COLOSSUS_PIPELINE_FAILED " + state.error);
  });
});
