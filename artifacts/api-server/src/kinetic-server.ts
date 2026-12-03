import express from "express";
import cookieParser from "cookie-parser";
import { authMiddleware } from "./middlewares/authMiddleware";
import { enterpriseRouter } from "../../../src/enterprise/http.js";
import kineticRouter from "./routes/kinetic_native";

export const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb", strict: true }));
app.use(cookieParser());

app.get("/healthz", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({ status: "ok", service: "solvex-kinetic", paymentsEnabled: false });
});

app.get("/readyz", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    status: "ready",
    service: "solvex-kinetic",
    workflow: ["problem_intake", "kinetic_synthesis", "honest_verification_boundary", "solution_response"],
    synthesis: "available",
    independentEvidence: "not_connected",
    formalProof: "not_connected",
    externalModelProviders: "disabled",
  });
});

app.use(kineticRouter);
app.use("/api/enterprise", (req, res, next) => {
  Promise.resolve(authMiddleware(req, res, next)).catch(next);
}, enterpriseRouter);

const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

if (process.env.KINETIC_TEST_MODE !== "true") {
  app.listen(port, "0.0.0.0", () => {
    console.log(`[SOLVEX-KINETIC] listening on 0.0.0.0:${port}; payments disabled`);
    if (process.env.SOLVEX_B2B_EXECUTION_ON_BOOT === "true") {
      const problem = {
              "title": "Enterprise third-party and software supply-chain cyber-risk blind spot",
              "category": "b2b-third-party-cyber-risk-and-operational-resilience",
              "description": "REAL B2B PROBLEM — source-grounded, bounded research case, not a claim about a named company.\n\nPROBLEM: Large enterprises depend on complex networks of direct suppliers, subcontractors, cloud platforms, software vendors, managed service providers and shared digital infrastructure. Security, procurement, legal, operations and business-continuity teams often hold fragmented records. They cannot reliably answer, with current evidence: (1) which suppliers and software/services support critical business processes; (2) which fourth parties and shared providers create concentration or correlated-failure risk; (3) what data, systems or operational privileges each provider can access; (4) whether a supplier incident affects this enterprise, and how severely; (5) which continuity alternatives are actually viable; and (6) who owns each response decision. During a cyber incident or supplier outage, stale questionnaires, incomplete dependency maps, inconsistent risk ratings and disconnected incident workflows delay prioritization and can create both missed exposures and false alarms.\n\nPUBLIC EVIDENCE: World Economic Forum, Global Cybersecurity Outlook 2026, section on supply chains amid opacity and concentration risks, reports that 65% of large companies by revenue identify third-party and supply-chain vulnerabilities as a greatest challenge to cyber resilience, up from 54% in 2025. The report describes interconnected digital dependencies that are often not clearly mapped and explains that compromise or disruption at one supplier can cascade across production, operations, suppliers and customers. Source: https://reports.weforum.org/docs/WEF_Global_Cybersecurity_Outlook_2026.pdf (section 3.5, p.45; published 2026-01-12). This is survey-level evidence of a broad challenge, not proof about any specific company's exposure.\n\nTASK: Run SOLVEX Kinetic/Tether Bubble on this problem. Identify the central contradictions and interdependencies: visibility versus confidentiality; speed versus evidence quality; broad supplier coverage versus limited assessment capacity; supplier self-attestation versus independently corroborated evidence; local vendor risk versus fourth-party concentration; continuity versus cost; and automated prioritization versus accountable human authority. Use the engine's actual paradox-key activation and 54-node propagation. Do not force all 120 keys or all 54 nodes to activate, and do not infer that activation proves a solution.\n\nREQUIRED CANDIDATE OUTPUT: Design a practical B2B operating solution that includes:\n1. A canonical, tenant-scoped supplier/service dependency register with critical business process, service, data class, access/privilege, hosting/region, subcontractor/4th-party dependencies, contract owner and business owner.\n2. Evidence-backed criticality and risk tiers based on business impact, access, dependency concentration, exploit/incident evidence, substitutability and recovery time—not questionnaire score alone.\n3. Continuous evidence intake with provenance, timestamps, freshness/expiry, source reliability, corroboration, confidence/uncertainty and dispute handling; clearly distinguish supplier assertions from independent evidence.\n4. A graph of supplier-to-service-to-process dependencies and shared concentration points, with explainable blast-radius scenarios and explicit unknown edges.\n5. A supplier incident workflow linking verified advisories and internal telemetry to affected services/processes, triage ownership, containment options, communications and recovery checkpoints.\n6. Resilience controls: tested alternatives, exit/transition plans, backup and recovery validation, manual workarounds, recovery objectives and tabletop exercises.\n7. Human-governed remediation and escalation. No autonomous blocking, contract termination, supplier accusation, public disclosure, or production change.\n8. Privacy and security controls: least privilege, tenant isolation, purpose limitation, encryption, data minimization, protected incident details and no unnecessary collection of personal data.\n\nJIT SOFTWARE REQUIREMENT: Specify tailored software modules, entities, roles/permissions, workflows, audit/provenance model, integrations and deployment assumptions. Include acceptance tests for tenant isolation, stale evidence, conflicting supplier claims, unknown fourth-party links, false-positive incident matching, concentration risk, and human approval.\n\nMEASUREMENT: Define baseline-dependent indicators: percentage of critical services with verified dependency coverage; evidence freshness and independent corroboration; time from verified supplier incident to affected-service assessment; concentration exposure; tested recovery/exit coverage; time to assign an accountable owner; and false-positive/false-negative review rates. Define denominators. Do not invent an enterprise baseline, savings, ROI or breach probability.\n\nEVIDENCE AND AUTHORITY BOUNDARY: Mark public-source facts, hypotheses, missing company-specific evidence and proposed controls separately. No live company asset inventory, supplier contracts, telemetry or incident data is provided. Do not claim a specific supplier is compromised or a specific company is exposed. Do not scan, probe, contact or modify any supplier system. No legal/compliance certification is made.\n\nFAIL-CLOSED: Candidate analysis only unless independent company evidence, verifier attestation, durable audit persistence and authorized human approval are connected. Do not claim the candidate is verified, deployed, integrated with a customer's systems, or authorized for distribution."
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
