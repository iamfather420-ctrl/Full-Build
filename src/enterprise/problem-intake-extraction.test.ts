import assert from "node:assert/strict";
import test from "node:test";
import { extractEngineeringSpecFromText } from "./problem-intake-extraction.js";

test("extracts title and industry from standalone headings in a pasted problem", () => {
  const raw = [
    "Problem Title", "",
    "Self-Hosted, Zero-Dependency End-to-End AI Music & Music Video Synthesis Platform", "",
    "Industry", "",
    "Generative Media, Music Video Production, Creative Software, Entertainment Tech", "",
    "Business Problem Description", "",
    "Creators need a self-hosted platform that turns uploaded audio and user-provided images into synchronized music videos.", "",
    "Constraints", "",
    "No external paid APIs or proprietary model weights.", "",
    "Desired Outcome", "",
    "Analyze the uploaded audio, sequence and animate uploaded images, synchronize scenes to the original track, and render an MP4. Do not compose or generate music."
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
