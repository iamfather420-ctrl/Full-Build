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
        title: "Ancient-language experiment — Pyramid Texts of Unas, opening PT 23",
        description: `PRIMARY SOURCE: Pyramid Texts of Unas (Wenis/Unis), Pyramid of Unas at Saqqara, late Fifth Dynasty, approximately 2375–2345 BCE. This is an ancient funerary corpus carved on pyramid chamber walls, not a bound book. It is described by the Fontes edition as 217 utterances / 10,812 words; the opening PT 23 is a documented passage in the corpus. Source edition: Old Egyptian text, transliteration, morphology and available hieroglyphs from Doris Topmann's Thesaurus Linguae Aegyptiae via Simon D. Schweitzer's Ancient Egyptian Database (CC BY-SA 4.0); see https://fontes.page/texts/egy-pyramid-texts-unas/ . The edition notes that English beneath the words consists of glosses, not a full continuous English translation. Do not invent missing hieroglyphs or treat glosses as a literal complete translation.

SOURCE PASSAGE — PT 23, opening (transliteration and word glosses as presented by Fontes):
1. Wsjr (Osiris) jṯi̯ (take) nto =kyou/your msḏḏ (what is hateful) Wnjs (Unas) nb (wall)
2. mdwi̯ (speak) m (with/of) rn (name) =f (he/his) ḏw (be-bad); Ḏḥw,tj (Thoth) j:zj (go) jṯi̯ (take) s (him) n (for) Wsjr (Osiris)
3. jni̯ (bring) mdwi̯ (speak) m (with/of) rn (name) ⟨n⟨,j⟩⟩ (of) Wnjs (Unas) ḏw (be-bad); di̯ (place) n (for) =k (you/your) s (him) m (in) ḏr,t (hand) =k (your)
4. ḏ⟨d⟩-mdw (recitation) z (time) 4; m (do-not) sfḫḫ (release) =k (you/your) jm (with/of) =f (him); zꜣu̯ (take-care) ⟨j⟩mi̯ (not-be) =k (you/your) sfḫḫ.w (release) jm (with/of) =f (him)
Ritual rubric: z⟨ꜣ⟩ṯ — pour-libation.

EXPERIMENTAL TASK: Analyze this historically situated text as a language-and-symbol system. Identify its textual structure, repeated/ritual instructions, named agents (Osiris, Thoth, Unas), actions (taking, speaking, bringing, placing, reciting, guarding/releasing), relationships among utterance and ritual action, and the role of repetition and libation. Separate directly attested wording/glosses from scholarly interpretation and from new hypotheses. Explain the likely function within its funerary context without claiming supernatural efficacy. Explore what new, useful, testable artifacts SOLVEX can derive from the text: a symbolic grammar, semantic relationship map, ritual-sequence model, comparative annotation schema, or software concept for preserving and exploring ancient texts. If proposing software, specify tailored modules, data entities, workflows, provenance, uncertainty labels, and acceptance tests. Do not invent source lines, symbols, translations, historical facts, or efficacy claims. Distinguish an actually generated software specification from a deployed application. The source corpus is much larger than this opening excerpt; label this run as a bounded PT 23 sample, not a run of all 217 utterances. Category: historical-language-symbolic-structure-analysis.`,
        category: "historical-language-symbolic-structure-analysis",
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
