import http from "node:http";

const kinetic = process.env.SOLVEX_KINETIC_URL;
const description = [
  "Build a site-specific noise and vibration monitoring, diagnosis, mitigation, and compliance operating system for xAI Colossus data-center power-generation equipment.",
  "Ingest calibrated acoustic and vibration sensors; preserve sensor identity, calibration, timestamps, location, weather, sampling intervals, equipment state, generator load, maintenance events, and mitigation state.",
  "Evaluate only site-specific permits, ordinances, and regulations. Generate corrective actions with accountable owners, deadlines, escalation, and mitigation-effectiveness tracking. Keep a tenant-scoped, tamper-evident evidence ledger.",
  "Design five operational node roles: sensor ingestion and calibration; equipment-state correlation; site-specific compliance rules; mitigation and corrective-action orchestration; independent verification and audit evidence.",
  "Public reporting of resident complaints, low-frequency rumble, noise, vibration, and mitigation spending is unverified context. Litigation allegations are not adjudicated facts. Do not treat reporting as measured telemetry or proof.",
  "Never invent sound levels, vibration amplitudes, exposure measurements, permit limits, violations, costs, or outcomes. Identify required site data, permits, calibrated instruments, chain-of-custody records, and independent measurements before factual compliance conclusions.",
  "Return the concrete solution, JIT software specification and artifact, actual node execution records, sandbox verifier results, evidence gaps, and release status. This test authorizes no external equipment controls, regulatory filings, public claims, or production changes."
].join(" ");

const problem = {
  title: "xAI Colossus environmental noise and vibration management",
  category: "REGULATORY_COMPLIANCE",
  description
};

const state = { status: "STARTING", startedAt: new Date().toISOString(), completedAt: null, stages: [] };
let finalResult = null;

async function post(path, body = problem) {
  const response = await fetch(new URL(path, kinetic), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(240000)
  });
  const raw = await response.text();
  let result;
  try { result = JSON.parse(raw); } catch (error) { result = { raw: raw.slice(0, 12000) }; }
  const stage = { path, httpStatus: response.status, ok: response.ok, result };
  state.stages.push(stage);
  console.log("SOLVEX_COLOSSUS_STAGE " + JSON.stringify(stage));
  if (!response.ok) throw new Error(path + " returned HTTP " + response.status);
  return result;
}

async function execute() {
  if (!kinetic) throw new Error("SOLVEX_KINETIC_URL is not configured");
  state.status = "RUNNING_ENGINE_SOLUTION_SANDBOX_RETURN";
  const engine = await post("/kinetic/solve", problem);
  state.status = "RUNNING_CUSTOMER_PROOF_TERMINAL";
  const proofTerminal = await post("/kinetic/proof-terminal", {
    ...problem,
    solution: engine.solution,
    solutionKind: engine.solution && engine.solution.solutionKind || "CANDIDATE",
    adapterNodeExecution: engine.adapterNodeExecution || null
  });
  finalResult = {
    pipeline: "SOLVEX_COLOSSUS_ENGINE_SANDBOX_PROOF_TERMINAL_RETURN",
    engineProblemId: engine.universalEngine && engine.universalEngine.problemId || null,
    engineJobId: engine.universalEngine && engine.universalEngine.jobId || null,
    solution: engine.solution || null,
    proofTerminal,
    proofTerminalStatus: proofTerminal.terminalStatus || null,
    proofTerminalChecks: proofTerminal.checks || [],
    remoteVerifier: engine.remoteVerifier || null,
    sandboxVerification: engine.sandboxVerification || null,
    catalogExecution: engine.catalogExecution || null,
    adapterNodeExecution: engine.adapterNodeExecution || null,
    tetherNetwork: engine.tetherNetwork || null,
    jitArtifactSha256: engine.universalEngine && engine.universalEngine.jitArtifactSha256 || null,
    universalEngine: engine.universalEngine || null,
    status: engine.status || null,
    verification: engine.verification || null,
    releaseStatus: engine.status || null,
    fullEngineResponse: engine
  };
  state.status = "COMPLETED_WITH_ENGINE_AND_PROOF_TERMINAL_RETURN";
  state.completedAt = new Date().toISOString();
  console.log("SOLVEX_COLOSSUS_FINAL " + JSON.stringify(finalResult));
}

const server = http.createServer(function (req, res) {
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  if (req.url === "/health") {
    res.writeHead(200);
    res.end(JSON.stringify({ service: "solvex-colossus-full-engine-pipeline", status: state.status }));
    return;
  }
  if (req.url === "/" || req.url === "/result") {
    const code = state.status === "COMPLETED_WITH_ENGINE_AND_PROOF_TERMINAL_RETURN" ? 200 : state.status === "FAILED" ? 500 : 202;
    res.writeHead(code);
    res.end(JSON.stringify({ state: state, finalResult: finalResult }, null, 2));
    return;
  }
  res.writeHead(404);
  res.end(JSON.stringify({ error: "not_found" }));
});

server.listen(Number(process.env.PORT || 10000), "0.0.0.0", function () {
  console.log("SOLVEX_COLOSSUS_PIPELINE_SERVICE_READY");
  execute().catch(function (error) {
    state.status = "FAILED";
    state.error = String(error && error.message || error);
    state.completedAt = new Date().toISOString();
    console.error("SOLVEX_COLOSSUS_PIPELINE_FAILED " + state.error);
  });
});
