import express from "express";
import kineticRouter from "./routes/kinetic_native";

export const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb", strict: true }));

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

const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

if (process.env.KINETIC_TEST_MODE !== "true") {
  app.listen(port, "0.0.0.0", () => {
    console.log(`[SOLVEX-KINETIC] listening on 0.0.0.0:${port}; payments disabled`);
    if (process.env.SOLVEX_B2B_EXECUTION_ON_BOOT === "true") {
      const problem = {
              "title": "Colombia 2025 — unresolved multi-party armed conflict and peace-process fragmentation",
              "description": "BOUNDED SOURCE-GROUNDED TEST. Primary source: Uppsala Conflict Data Program (UCDP), Colombia country page and Colombia: Government conflict page, accessed 2026-12-03:\n- https://ucdp.uu.se/country/100\n- https://ucdp.uu.se/conflict/289\nUCDP's 2025 account states that Colombia's \"Total Peace\" policy faced serious setbacks; talks with multiple actors were disrupted by repeated ceasefire violations and limited progress; bilateral ceasefires were not renewed; armed-group fragmentation produced new factions; and violence persisted.\nUCDP lists five active state-based dyads in 2025: Government of Colombia–ELN; Government of Colombia–FARC-EMC; Government of Colombia–FARC-Segunda Marquetalia; Government of Colombia–EGC; Government of Colombia–EMBF. It also describes competition among armed groups over illicit economies, trafficking routes, and strategic territory, and harm to civilians including social leaders.\nHistorical context: the 2016 agreement between the Government of Colombia and FARC transformed that conflict; FARC transitioned toward a political movement, while dissident factions continued armed activity. UCDP describes the 2025 situation as fragmented and multi-party.\nEVIDENCE BOUNDARY: Treat the above as source-reported facts, not a complete current intelligence picture. Do not infer actor authority, intentions, chain of command, local control, individual culpability, or current ceasefire status beyond the cited source. Do not invent statistics or claim that a peace agreement binds non-signatories. Mark unknowns and contested claims explicitly.\nTASK: Run the actual SOLVEX Kinetic/Tether Bubble pipeline on this real unresolved conflict as a peaceful conflict-resolution and civilian-protection problem. Identify the core contradictions and interdependencies across representation/authority, faction fragmentation, ceasefire observability, territorial/economic incentives, agreement implementation, civilian protection, and continuity across political changes. Distinguish source facts, reasoned hypotheses, missing evidence, and proposed interventions. Identify which paradoxes and connected nodes are relevant through the engine's own activation process; do not force all 120 to activate and do not invent activation counts.\nREQUIRED OPERATIONAL OUTPUT: Produce a concrete, nonviolent, evidence-grounded resolution architecture with:\n1) a party/faction/representative registry that records the scope and evidence for each representative's authority;\n2) a commitment ledger mapping each commitment to the parties that explicitly accepted it, geographic/time scope, verification method, and status;\n3) independent ceasefire and incident evidence intake with source provenance, corroboration, uncertainty, and dispute handling;\n4) a civilian-protection and humanitarian-impact monitoring workflow;\n5) a fragmentation/change-control process that prevents a commitment by one faction being incorrectly attributed to another;\n6) neutral human review and escalation for disputed evidence and alleged violations;\n7) safeguards against surveillance, retaliation, disclosure of sensitive civilian identities, or using the system to support armed operations.\nJIT SOFTWARE REQUIREMENT: Generate a tailored software specification if the engine can support it. Include modules, data entities, workflows, roles/permissions, audit and provenance model, integrations, deployment assumptions, and acceptance tests. Candidate entities include Actor, Faction, Representative, AuthorityEvidence, Agreement, Commitment, GeographicScope, IncidentReport, EvidenceItem, Verification, CivilianImpactIndicator, Dispute, ReviewDecision, and AuditEvent. Do not claim software is deployed or integrated into Colombian institutions.\nMEASUREMENT: Propose measurable indicators such as verified commitment completion, corroborated ceasefire incidents, time to neutral review, civilian-harm indicators from independent sources, and recurrence of violations. Define denominators and data-quality limitations. Do not promise a reduction in violence or calculate ROI without baseline data.\nFAIL-CLOSED: Do not issue a definitive peace settlement, assign blame, certify ceasefire compliance, or recommend coercive/violent action. If independent evidence, verifier attestation, durable audit storage, or human authorization is unavailable, mark the result candidate-only and distribution-blocked. A correct finding that evidence is insufficient is a valid outcome.\nCategory: peace-process-analysis-and-civilian-protection. Scope: UCDP's documented 2025 summary, not live operational intelligence."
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
              executionTrace: parsed.tetherNetwork?.execution_trace ? {
                schema_version: parsed.tetherNetwork.execution_trace.schema_version,
                semantics: parsed.tetherNetwork.execution_trace.semantics,
                event_count: parsed.tetherNetwork.execution_trace.event_count,
                event_kinds: parsed.tetherNetwork.execution_trace.event_kinds,
                sample_events: [
                  ...(parsed.tetherNetwork.execution_trace.events || []).slice(0, 3),
                  ...(parsed.tetherNetwork.execution_trace.events || []).slice(-3)
                ]
              } : null,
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
