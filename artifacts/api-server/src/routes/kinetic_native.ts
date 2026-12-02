import { Router } from "express";
import { resolveHeuristic, kernelStatus, type ParadoxState } from "../lib/heuristic-kernel";

const router = Router();

/**
 * Run a plain-language business problem through the existing deterministic
 * Kinetic synthesis kernel. This path is stateless: no payment, Daisy, vault,
 * escrow, marketplace, or database writes occur.
 *
 * The returned synthesis is a proposal, not independent evidence or proof.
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

  const problemText = `${title}\n\n${description}`;
  const input: ParadoxState = {
    title: problemText,
    category,
    entropy: 0,
    ageMs: 0,
  };
  const resolution = resolveHeuristic(input);
  res.json({
    success: true,
    status: "SYNTHESIS_ONLY",
    verification: {
      status: "NOT_VERIFIED",
      evidenceChecked: false,
      independentProof: false,
      explanation: "The Kinetic heuristic generated a candidate synthesis. No external evidence or independent proof was evaluated.",
    },
    engine: kernelStatus(),
    input: { title, description, category },
    solution: resolution,
  });
});

export default router;
