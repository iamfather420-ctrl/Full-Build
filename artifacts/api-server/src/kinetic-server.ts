import { createServer } from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { logger } from "./lib/logger";
import { authMiddleware } from "./middlewares/authMiddleware";
import authRouter from "./routes/auth_native";
import { enterpriseRouter } from "../../../src/enterprise/http.js";
import { startJobMaintenanceLoop } from "../../../src/enterprise/worker.js";
import { createUniversalOperatorRouter } from "../../../src/enterprise/universal-operator-router.js";
import kineticRouter from "./routes/kinetic_native";
import guestPreviewRouter from "./routes/guest-preview";
import publicInquiriesRouter from "./routes/public-inquiries";
import { nonprofitPublicRouter } from "../../../src/enterprise/nonprofit-http.js";
import adminInquiriesRouter from "./routes/admin-inquiries";
import daisyKineticRouter from "../../../src/api/DaisyKineticRouter.js";
import { attachDaisySessionServer } from "../../../src/api/daisySessionServer.js";
import daisyVoiceRouter from "./routes/daisy-voice";
import { initializeWorkerPool } from "./lib/workers";
import { applySecurityHeaders } from "./lib/http-security";

export const shouldRunB2bBootExecution = (env: NodeJS.ProcessEnv = process.env): boolean => env.SOLVEX_B2B_EXECUTION_ON_BOOT === "true" && env.SOLVEX_B2B_EXECUTION_ON_BOOT_APPROVED === "true";
export const shouldInitializeTetherNodes = (env: NodeJS.ProcessEnv = process.env): boolean => env.SOLVEX_TETHER_NODES_ENABLED === "true";

export const app = express();
app.disable("x-powered-by");
app.use(applySecurityHeaders);
app.use(pinoHttp({ logger }));
// Enterprise Kinetic receives bounded, digest-checked supporting-document text from the worker.
// Keep a finite parser cap above the worker's 256 KiB aggregate extraction allowance.
app.use(express.json({ limit: "2mb", strict: true }));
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


app.use(kineticRouter);
app.use(guestPreviewRouter);
app.use(publicInquiriesRouter);
app.use(nonprofitPublicRouter);

// Reuse the existing OIDC authorization-code/PKCE and session lifecycle on
// Render. The same middleware resolves the signed tenant principal before
// enterprise routes run; no caller-supplied tenant identity is trusted.
// The marketplace catalog is public, read-only, and contains only separately approved products.
app.use(["/api/enterprise/marketplace/catalog", "/api/enterprise/marketplace/products"], (req, res, next) => {
  const origin = req.header("origin") ?? "";
  const allowed = new Set([
    "https://uarefake.com",
    "https://www.uarefake.com",
    "https://uarefake.space",
    "https://www.uarefake.space",
    "https://localhost",
    "capacitor://localhost",
    "ionic://localhost",
  ]);
  if (origin && !allowed.has(origin)) {
    res.status(403).json({ state: "ORIGIN_NOT_ALLOWED", products: [], execution_authorized: false });
    return;
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Accept");
  res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (req.method !== "GET") {
    res.status(405).json({ state: "METHOD_NOT_ALLOWED" });
    return;
  }
  next();
});

app.use("/api", (req, res, next) => {
  Promise.resolve(authMiddleware(req, res, next)).catch(next);
});
app.use("/api", authRouter);
// Canonical Daisy speech. Tenant sessions are resolved by the /api auth middleware.
// Public .com/.space origins are rate-limited inside the voice router. Failure never
// substitutes OpenAI nova, Android TTS, or any other voice.
app.use("/api/daisy/voice", daisyVoiceRouter);
// Daisy AI is served in-process by DaisyBackendRouter. Cross-origin .com/.space/Android
// callers use the explicit origin allowlist. Unauthenticated visitors receive only the
// rate-limited public guide scope. Tenant session is required for status, OS, discovery,
// and problem submission. This is an auth-surface change and needs owner review.
app.use("/api/daisy", daisyKineticRouter);
app.use("/api/admin", adminInquiriesRouter);
// Universal Operator catalog — shared by .space and unified APK.
// Tenant-session gated inside createUniversalOperatorRouter; catalog-only (no grants).
enterpriseRouter.use(createUniversalOperatorRouter());
app.use("/api/enterprise", enterpriseRouter);

const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

if (process.env.KINETIC_TEST_MODE !== "true") {
  const server = createServer(app);
  attachDaisySessionServer(server);
  let maintenanceLoop: ReturnType<typeof startJobMaintenanceLoop> | null = null;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      maintenanceLoop?.stop();
      server.close(() => process.exit(0));
    });
  }
  server.listen(port, "0.0.0.0", () => {
    // Kinetic is the runtime control plane and already owns the runtime DB
    // credential. The isolated worker does not receive that credential.
    if (process.env.SOLVEX_ENTERPRISE_DATABASE_URL?.trim()) {
      maintenanceLoop = startJobMaintenanceLoop();
      console.log("[SOLVEX-ENTERPRISE-MAINTENANCE] runtime lease reaper and Stage 22 reconciler started");
    } else {
      console.error("[SOLVEX-ENTERPRISE-MAINTENANCE] disabled: runtime database credential is missing");
    }
    if (shouldInitializeTetherNodes()) initializeWorkerPool();
    console.log(`[SOLVEX-KINETIC] listening on 0.0.0.0:${port}; payments disabled; Tether node grid ${shouldInitializeTetherNodes() ? "explicitly enabled" : "disabled"}`);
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
