import assert from "node:assert/strict";
import test from "node:test";
import { extractEngineeringSpecFromText } from "./problem-intake-extraction.js";

test("extracts title and industry from standalone headings in a pasted problem", () => {
  const raw = [
    "Problem Title", "",
    "Self-Hosted, Zero-Dependency End-to-End AI Music & Music Video Synthesis Platform", "",
    "Industry", "",
    "Generative Media, Music Production, Creative Software, Entertainment Tech", "",
    "Business Problem Description", "",
    "Creators need a self-hosted music and video synthesis platform.", "",
    "Constraints", "",
    "No external paid APIs or proprietary model weights.", "",
    "Desired Outcome", "",
    "Generate full songs, edit stems, and assemble synchronized videos."
  ].join("\n");
  const result = extractEngineeringSpecFromText(raw);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.missing.includes("businessProblemTitle"), false);
    assert.equal(result.missing.includes("industry"), false);
    assert.equal(result.missing.includes("completeProblemDescription"), false);
  }
});

test("accepts colon-delimited and markdown-prefixed headings", () => {
  const raw = [
    "## Problem Title:", "A test product title",
    "- Industry:", "Creative Software",
    "Business Problem Description:",
    "A sufficiently detailed description of the actual business problem."
  ].join("\n");
  const result = extractEngineeringSpecFromText(raw);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.missing.includes("businessProblemTitle"), false);
    assert.equal(result.missing.includes("industry"), false);
    assert.equal(result.missing.includes("completeProblemDescription"), false);
  }
});
