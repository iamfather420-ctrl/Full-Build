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
        title: "Ancient-language challenge — Pyramid Texts of Unas, opening utterance PT 23",
        description: "PRIMARY-SOURCE CREATIVE/STRUCTURAL TEST. Source: Pyramid Texts of Unas, Saqqara, Fifth Dynasty, c. 2375–2345 BCE. This is an excerpt from the earliest known corpus of Egyptian funerary spells, not a complete bound book. Scholarly edition/transcription: Doris Topmann's TLA edition via the Ancient Egyptian Database, presented by Fontes. The source page identifies 217 utterances (PT 23–321), 10,812 words; it notes that the opening is presented in transliteration with word-level English glosses, and Unicode hieroglyphs are available for selected sections. Original title/name glyph sequence shown by the source: 𓆓𓌃 𓇓𓏏𓅱𓈖𓇋𓋴. Opening excerpt PT 23, preserving the source's transliteration and glosses: (1) Wsjr / Osiris; jṯi̯ / take; nto / you/your; msḏḏ / what is hateful; Wnjs / Unas; nb / wall. (2) mdwi̯ / speak; m / with/of; rn / name; =f / he/his; ḏw / be-bad; Ḏḥw,tj / Thoth; j:zj / go; jṯi̯ / take; sw / him; n / for; Wsjr / Osiris. (3) jni̯ / bring; mdwi̯ / speak; m / with/of; rn / name; ⟨n⟨,j⟩⟩ / of; Wnjs / Unas; ḏw / be-bad; di̯ / place; n / for; sw / him; m / in; ḏr,t / hand; =k / you/your. (4) ḏ⟨d⟩-mdw / recitation; z / time; 4 / four; m / do-not; sfḫḫ / release; =k / you/your; jm / with/of; =f / he/his; zꜣ / take-care; ⟨j⟩mi̯ / not-be; =k / you/your; sfḫḫ.w / release; jm / with/of; =f / he/his. Ritual notation in the source: pour libation; recite four times. IMPORTANT: English glosses are word-level aids, not a complete literary translation. Do not silently reconstruct missing hieroglyphs, normalize editorial brackets away, or claim this short excerpt represents all 217 utterances. Task: analyze the historically attested language and ritual text as a cultural-symbolic system. Separate directly attested wording, editorial/transliteration decisions, glosses, scholarly interpretation and your own generated hypotheses. Identify recurring semantic structures (speech, naming, transfer, protection, ritual repetition, agency, transformation, relation between words and action). Generate novel but clearly labeled creative/computational constructs inspired by those structures: a symbolic grammar, a compositional language model, a repeatable meaning-to-action protocol, and a software concept that could let users construct and test symbolic sequences. Do not claim supernatural efficacy, historical facts not in source, or that modern interpretations reproduce ancient religious practice. Include provenance, uncertainties, falsifiable tests, ethical/cultural context, and a JIT software specification with data model, workflows, validation rules, UI concepts and acceptance tests. Do not present this as an authentic ancient ritual or encourage performance of a funerary rite. Source: https://fontes.page/texts/egy-pyramid-texts-unas/ ; scholarly database edition: https://simondschweitzer.github.io/aed-tei/",
        category: "ancient-text-symbolic-language-structure"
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
