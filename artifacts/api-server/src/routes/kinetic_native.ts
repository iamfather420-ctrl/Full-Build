import { Router } from "express";
import { resolveHeuristic, kernelStatus, type ParadoxState } from "../lib/heuristic-kernel";
import { createCrystalClearManifest } from "../lib/crystal-clear-gate";

const router = Router();

/**
 * Run a plain-language business problem through Kinetic and the Crystal Clear
 * compliance boundary. The boundary hashes the result and fails closed:
 * it never claims independent proof, durable immutability, or authorization
 * when those controls are not connected.
 */
router.post("/kinetic/solve", async (req, res) => {
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim() : "business";
  if (!title || !description) {
    res.status(400).json({ error: "title and description are required" });
    return;
  }
  if (title.length > 300 || description.length > 12000 || category.length > 80) {
    res.status(413).json({ error: "problem input exceeds supported length" });
    return;
  }

  const problem = { title, description, category };
  const input: ParadoxState = {
    title: `${title}\n\n${description}`,
    category,
    entropy: 0,
    ageMs: 0,
  };
  const solution = resolveHeuristic(input);
  const manifest = createCrystalClearManifest({ problem, solution });

  res.setHeader("Cache-Control", "no-store");
  res.json({
    success: true,
    status: "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED",
    verification: {
      status: "NOT_VERIFIED",
      evidenceChecked: false,
      independentProof: false,
      explanation: "Kinetic generated a candidate synthesis. The Crystal Clear boundary hashed the manifest but independent evidence, verification, durable immutability, and release authorization are not connected.",
    },
    engine: kernelStatus(),
    input: problem,
    solution,
    crystalClear: manifest,
  });
});

export default router;
