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
        title: "Linear A HT 117a — unresolved contradiction between two transcription layers",
        description: `CONTROLLED BASELINE TEST — preserve both source readings; do not select or translate either one.

Primary inscription: HT 117a, Haghia Triada, Linear A, position 2 of the sign group conventionally rendered te-*56-re.

SOURCE CLAIM A — SigLA word-list layer: te-*56-re; sign sequence AB004 AB056 AB027. AB056 is the identified sign *56 and has no conventional phonetic value assigned.

SOURCE CLAIM B — lineara.xyz glyph-by-glyph layer as decoded by lineara.eu: te-ja-re; sign sequence AB004 AB057 AB027. AB057 is conventionally read ja.

CONFLICT: both layers describe the same position in the same inscription but disagree at sign 2: AB056 versus AB057. The documenting source explicitly leaves this unresolved and does not choose between them. References: https://www.lineara.eu/documents/HT-117a/ ; https://patriapugliese.com/en/entities/sign-group/te-56-re ; https://sigla.phis.me/about.html

TASK: Run the existing SOLVEX Kinetic/Tether Bubble baseline on this contradiction. Keep Source Claim A and Source Claim B as separate competing claims. Identify which paradox records and nodes the current router activates from the explicit evidence. Do not convert sign IDs into invented meanings, do not infer a translation, and do not treat a lexical match as proof. If the current runtime cannot compare or adjudicate the branches, say so explicitly and return UNRESOLVED rather than choosing one.

OUTPUT REQUIREMENT: preserve the inscription identifier, position, both exact readings, both sign sequences, source provenance, and the disputed position. Separate observed source facts from engine-generated routing signals and unknowns. This is a baseline capability test, not a claim that Linear A has been deciphered. Category: linear-a-contradiction-baseline.`,
        category: "linear-a-contradiction-baseline",
        hypotheses: [
          { id: "claim-a", label: "SigLA word-list layer", statement: "te-*56-re", evidenceTokens: ["AB004", "AB056", "AB027"], provenance: "https://patriapugliese.com/en/entities/sign-group/te-56-re", evidenceUnit: "HT-117a-position-2", disputedFeature: "sign-2" },
          { id: "claim-b", label: "lineara.eu glyph-by-glyph layer", statement: "te-ja-re", evidenceTokens: ["AB004", "AB057", "AB027"], provenance: "https://www.lineara.eu/documents/HT-117a/", evidenceUnit: "HT-117a-position-2", disputedFeature: "sign-2" }
        ]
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
