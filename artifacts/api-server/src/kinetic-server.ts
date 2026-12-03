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
        title: "Salesforce FY2026 accounts-receivable growth and cash-conversion investigation",
        description: "REAL COMPANY PUBLIC-DATA TEST — Salesforce, Inc. FY2026 Form 10-K filed with the U.S. SEC. Publicly reported facts: accounts receivable, net was $14.339 billion at January 31, 2026 versus $11.945 billion at January 31, 2025; FY2026 cash-flow statement reports a $2.160 billion use of operating cash from the change in accounts receivable, net of business combinations; FY2026 revenue was $41.525 billion, up 10% year over year; net cash provided by operating activities was $14.996 billion; the company says typical customer payment terms are within 30 days, invoices are generally annual and in advance, and quarterly cash flow is seasonal; the filing also says acquisitions can affect receivables and operating cash flow. Task: produce an operational, evidence-disciplined accounts-receivable and cash-conversion investigation tailored to Salesforce's disclosed subscription/enterprise billing model. Separate reported facts from hypotheses. Determine which explanations can and cannot be distinguished from public aggregate data (including revenue growth, billing seasonality, acquisition effects, invoice disputes, approval friction, payment timing, and collection performance). Specify the exact internal invoice-level data and reconciliations needed, prioritised interventions, accountable owners, workflow controls, measurable KPIs, and a JIT software implementation plan. Do not claim that Salesforce has a late-payment problem merely because receivables rose; do not invent invoice-level facts, DSO, overdue ageing, customer behaviour, savings, ROI, or legal conclusions. Source: Salesforce FY2026 Form 10-K, SEC accession 0001140361-26-015165, https://www.sec.gov/Archives/edgar/data/1108524/000114036126015165/ef20070692_ars.pdf",
        category: "public-company-receivables-cash-conversion",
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
