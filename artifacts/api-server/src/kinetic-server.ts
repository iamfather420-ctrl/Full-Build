import express from "express";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createS3EnterpriseArtifactStore } from "../../../src/enterprise/artifact-store.js";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { logger } from "./lib/logger";
import { authMiddleware } from "./middlewares/authMiddleware";
import authRouter from "./routes/auth_native";
import { enterpriseRouter } from "../../../src/enterprise/http.js";
import kineticRouter from "./routes/kinetic_native";
import { initializeWorkerPool } from "./lib/workers";

export const shouldRunB2bBootExecution = (env: NodeJS.ProcessEnv = process.env): boolean => env.SOLVEX_B2B_EXECUTION_ON_BOOT === "true" && env.SOLVEX_B2B_EXECUTION_ON_BOOT_APPROVED === "true";
export const shouldInitializeTetherNodes = (env: NodeJS.ProcessEnv = process.env): boolean => env.SOLVEX_TETHER_NODES_ENABLED === "true";

export const app = express();
app.disable("x-powered-by");
app.use(pinoHttp({ logger }));
app.use(express.json({ limit: "64kb", strict: true }));
app.use(cookieParser());

app.get("/healthz", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    status: "ok",
    service: "solvex-kinetic",
    paymentsEnabled: false,
    buildCommit: process.env.RENDER_GIT_COMMIT ?? process.env.SOLVEX_BUILD_COMMIT ?? null,
  });
});

app.get("/readyz", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    status: "ready",
    service: "solvex-kinetic",
    workflow: ["universal_problem_intake", "problem_decomposition", "paradox_eater", "tether_routing", "kinetic_synthesis", "jit_artifact", "honest_verification_boundary", "solution_response"],
    synthesis: "available",
    independentEvidence: "local_structural_assessment_only_not_factual_verification",
    formalProof: "not_connected",
    externalModelProviders: "disabled",
  });
});


/**
 * One-shot private-storage smoke test. Disabled unless explicitly enabled in
 * the service environment and always protected by the existing execution token.
 * It writes synthetic bytes, reads them back through the same S3 adapter, and
 * verifies byte equality + SHA-256. It never touches customer artifacts.
 */
app.post("/__internal/artifact-storage-roundtrip", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (process.env.SOLVEX_ARTIFACT_STORAGE_DIAGNOSTIC_ENABLED !== "true") {
    res.status(404).json({ state: "NOT_FOUND" });
    return;
  }
  const expectedToken = process.env.SOLVEX_EXECUTION_TOKEN ?? "";
  const suppliedToken = req.header("authorization")?.replace(/^Bearer\\s+/i, "") ?? "";
  const expectedBytes = Buffer.from("SOLVEX private artifact storage round-trip diagnostic v1\\n", "utf8");
  if (!expectedToken || suppliedToken.length !== expectedToken.length ||
      !timingSafeEqual(Buffer.from(suppliedToken), Buffer.from(expectedToken))) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  try {
    const tenantId = `solvex-storage-diagnostic:${randomUUID()}`;
    const jobId = randomUUID();
    const store = createS3EnterpriseArtifactStore();
    const stored = await store.put({
      tenantId, jobId, content: expectedBytes, contentType: "text/plain",
    });
    const retrieved = await store.get({
      tenantId, objectKey: stored.objectKey, expectedSha256: stored.artifactSha256,
    });
    const digest = createHash("sha256").update(retrieved).digest("hex");
    const matches = retrieved.equals(expectedBytes) &&
      digest === stored.artifactSha256 &&
      retrieved.length === stored.sizeBytes;
    if (!matches) {
      res.status(502).json({ state: "ARTIFACT_STORAGE_READBACK_MISMATCH", objectKey: stored.objectKey });
      return;
    }
    res.status(200).json({
      state: "ARTIFACT_STORAGE_ROUNDTRIP_PASSED",
      objectKey: stored.objectKey,
      storageProfile: stored.storageProfile,
      sizeBytes: stored.sizeBytes,
      sha256: digest,
      upload: "SUCCEEDED",
      readback: "SUCCEEDED",
      byteEquality: true,
      privateBucket: true,
    });
  } catch (error) {
    res.status(502).json({
      state: "ARTIFACT_STORAGE_ROUNDTRIP_FAILED",
      reason: error instanceof Error ? error.message.slice(0, 240) : "Unknown storage error",
    });
  }
});

app.use(kineticRouter);

// Reuse the existing OIDC authorization-code/PKCE and session lifecycle on
// Render. The same middleware resolves the signed tenant principal before
// enterprise routes run; no caller-supplied tenant identity is trusted.
app.use("/api", (req, res, next) => {
  Promise.resolve(authMiddleware(req, res, next)).catch(next);
});
app.use("/api", authRouter);
app.use("/api/enterprise", enterpriseRouter);

const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

if (process.env.KINETIC_TEST_MODE !== "true") {
  app.listen(port, "0.0.0.0", () => {
    if (shouldInitializeTetherNodes()) initializeWorkerPool();
    console.log(`[SOLVEX-KINETIC] listening on 0.0.0.0:${port}; payments disabled; Tether node grid ${shouldInitializeTetherNodes() ? "explicitly enabled" : "disabled"}`);
    if (process.env.SOLVEX_ARTIFACT_STORAGE_DIAGNOSTIC_ENABLED === "true") {
      void (async () => {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/__internal/artifact-storage-roundtrip`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${process.env.SOLVEX_EXECUTION_TOKEN ?? ""}`,
              "content-type": "application/json",
            },
            body: "{}",
            signal: AbortSignal.timeout(30_000),
          });
          const result = await response.json();
          console.log("[SOLVEX-ARTIFACT-STORAGE-DIAGNOSTIC] " + JSON.stringify({
            httpStatus: response.status, result,
          }));
        } catch (error) {
          console.error("[SOLVEX-ARTIFACT-STORAGE-DIAGNOSTIC] " +
            (error instanceof Error ? error.message : "diagnostic failed"));
        }
      })();
    }

    if (shouldRunB2bBootExecution()) {
      const problem = {
        title: "SAP On-Prem to vendor SaaS bidirectional integration",
        category: "B2B Enterprise SaaS",
        description: "Enterprise client reports a $150,000/year contract delayed by a missing custom bidirectional integration between legacy SAP On-Prem ERP and vendor SaaS. Customer-provided baseline: $50,000 estimated internal build cost and a six-week delivery bottleneck. Required solution: tenant-isolated JIT middleware with SAP OData and vendor SaaS REST adapters, canonical sales-order schema, versioned bidirectional mappings, durable queue/outbox, idempotent delivery, bounded retries, dead-letter quarantine and replay, reconciliation, audit events, and a verification sandbox. Proposed commercial terms supplied for this opportunity: $15,000 setup plus $2,500/month managed API retainer. Treat these figures as customer-provided, not independently validated; do not claim a signed contract, realized savings, customer acceptance, or recovered revenue. Production SAP private connectivity, actual customer schemas, vendor API specifications, credentials, and end-to-end transaction semantics remain unverified until supplied and approved by the customer. Do not connect to or modify customer systems. Generate the solution candidate and tailored JIT software specification; preserve NOT_VERIFIED and distribution BLOCKED unless independent evidence, independent verification, durable audit persistence, and human release authorization are actually present."
      };
      void (async () => {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/kinetic/execute`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${process.env.SOLVEX_EXECUTION_TOKEN ?? ""}`,
            },
            body: JSON.stringify(problem),
            signal: AbortSignal.timeout(120_000),
          });
          const body = await response.text();
          try {
            const parsed = JSON.parse(body);
            console.log("[SOLVEX-EXPERIMENT-SUMMARY] " + JSON.stringify({
              title: parsed.input?.title,
              status: parsed.status,
              verification: parsed.verification,
              engine: parsed.engine,
              activation: parsed.tetherNetwork?.corpus,
              activatedNodes: parsed.tetherNetwork?.brain?.activated_nodes,
              eventLinks: parsed.tetherNetwork?.tether_bubble?.event_links,
              hypothesisAnalysis: parsed.tetherNetwork?.hypothesis_analysis,
              solution: parsed.solution,
              crystalClear: parsed.crystalClear
            }));
          } catch (summaryError) {
            console.error("[SOLVEX-EXPERIMENT-SUMMARY] unable to parse response summary", summaryError);
          }
          console.log("[SOLVEX-B2B-ONE-SHOT] " + JSON.stringify({
            submittedAt: new Date().toISOString(),
            httpStatus: response.status,
            ok: response.ok,
            problem,
            response: body,
          }));
          if (!response.ok) console.error("[SOLVEX-B2B-ONE-SHOT] execution failed");
        } catch (error) {
          console.error("[SOLVEX-B2B-ONE-SHOT] execution error", error);
        }
      })();
    }
  });
}
