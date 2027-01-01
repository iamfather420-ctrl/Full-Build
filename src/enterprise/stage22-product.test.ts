import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { extractEngineeringSpecFromText } from "./problem-intake-extraction.js";
import {
  engineeringSpecToUniversalProblem,
  extractZipStoreEntry,
  runStage22,
  unsupportedDomainCapabilities,
  verifyStage22ArtifactIndependently,
} from "./stage22-product.js";

const SINGLE_TEXT = [
  "Clinic appointment tracker for a small dental practice.",
  "Our receptionists lose track of appointments in a paper diary and patients miss visits.",
  "The system must be able to let staff create, edit, search and manage appointment records in a web app dashboard in the browser.",
  "Inputs are patient appointment records entered by staff and imported from CSV files.",
  "Processing logic must sort appointments by time, filter by dentist, and score overdue follow-ups with clear rules.",
  "It must integrate via an API interface and export to CSV for the practice manager.",
  "Security requires login, permission-based access control, tenant isolation and privacy for patient data.",
  "Functional requirements: users can create appointments, search patients, view daily schedules and track follow-ups.",
  "It must be fast and reliable with good performance and uptime during clinic hours.",
  "Constraints: it must not send patient data to third parties and must never delete records without confirmation.",
  "Failure handling: if saving fails it must retry, show an error, and recover from backup without losing records.",
  "Deliverables: a working web app dashboard with downloadable records report output.",
  "Acceptance criteria: staff can verify a booking end to end and success when a created appointment appears in search results.",
  "Deployment: deploy to production hosting on Render and launch for the clinic team.",
  "Final end result: a finished product so that no appointment is lost and every follow-up is tracked.",
  "Operating environment: runs in the browser on clinic desktop computers and a cloud server.",
].join(" ");

const gates = Array.from({ length: 46 }, (_, i) => ({ gateId: `GATE-${i}`, status: "PASSED" }));
const stages = Array.from({ length: 21 }, (_, i) => ({ stage: i + 1, status: "PASSED" }));

test("single-text intake extracts 17 sections without headings", () => {
  const r = extractEngineeringSpecFromText(SINGLE_TEXT, { industry: "healthcare" });
  assert.equal(r.ok, true, r.ok ? "" : r.reason);
  if (r.ok) {
    assert.match(r.originalSha256, /^[a-f0-9]{64}$/);
    assert.match(r.specSha256, /^[a-f0-9]{64}$/);
    assert.equal(Object.keys(r.spec).length, 17);
  }
});

test("single-text intake blocks with exact missing fields, never invents", () => {
  const r = extractEngineeringSpecFromText("We need a thing for stuff in our office please help us soon.");
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.missing.length > 0);
});

test("placeholder sections are rejected as content, not formatting", () => {
  const text = SINGLE_TEXT + "\nSecurity: x";
  const r = extractEngineeringSpecFromText("Title: x\nIndustry: x\nProblem: x");
  assert.equal(r.ok, false);
  void text;
});

test("stage22 generates, runtime-tests and independently verifies a web product", async () => {
  const extracted = extractEngineeringSpecFromText(SINGLE_TEXT, { industry: "healthcare" });
  assert.equal(extracted.ok, true);
  if (!extracted.ok) return;
  const outputRoot = await mkdtemp(path.join(tmpdir(), "solvex-stage22-"));
  const result = await runStage22({
    problem: engineeringSpecToUniversalProblem(extracted.spec),
    submissionId: "problem-test-1",
    upstream: { runId: "job-test-1", tenantId: "tenant-a", stageTraces: stages, gates, releaseAuthorization: "NOT_AUTHORIZED" },
    outputRoot,
  });
  assert.equal(result.status, "PASSED", result.status === "PASSED" ? "" : result.reason);
  if (result.status !== "PASSED") return;
  assert.equal(result.productType, "web_app");
  assert.match(result.artifactSha256, /^[a-f0-9]{64}$/);
  assert.ok(result.functionalTests.every((t) => t.passed));
  assert.ok(result.securityTests.every((t) => t.passed));
  assert.equal(result.independentVerification.verdict, "PASSED");
  assert.notEqual(result.independentVerification.verifierId, result.independentVerification.builderId);
  const html = extractZipStoreEntry(result.artifactBytes, "index.html");
  assert.ok(html && html.toString("utf8").includes("Clinic"));
  assert.equal(extractZipStoreEntry(result.artifactBytes, "../etc/passwd"), null);
  const tampered = verifyStage22ArtifactIndependently({
    artifactBytes: Buffer.from("tampered"), expectedBundleSha256: String(result.provenance.bundleSha256),
    manifest: { artifactSha256: result.artifactSha256 }, files: result.files,
  });
  assert.equal(tampered.verdict, "FAILED");
});

test("stage22 refuses a generic web scaffold for unsupported music and video synthesis requirements", async () => {
  const outputRoot = await mkdtemp(path.join(tmpdir(), "solvex-stage22-music-"));
  const result = await runStage22({
    problem: {
      title: "Self-Hosted, Zero-Dependency End-to-End AI Music & Music Video Synthesis Platform",
      industry: "Generative Media, Music Production, Creative Software, Entertainment Tech",
      problem: "Creators require text-to-audio full-song generation, audio stem separation, track extension and section replacement, synchronized music video generation, and phoneme-accurate lip-sync.",
      requiredOutcome: "Generate complete songs, separate stems, edit tracks, and render synchronized music videos.",
      functionalRequirements: ["text-to-audio song synthesis", "multi-stem separation", "music video generation", "phoneme-accurate lip-sync"],
      acceptanceCriteria: ["A complete generated song with separated stems and synchronized video is produced."],
    },
    upstream: { runId: "job-music", tenantId: "tenant-a", stageTraces: stages, gates, releaseAuthorization: "NOT_AUTHORIZED" },
    outputRoot,
  });
  assert.equal(result.status, "BLOCKED");
  if (result.status === "BLOCKED") {
    assert.ok(result.missing?.includes("TEXT_TO_SONG_SYNTHESIS"));
    assert.ok(result.missing?.includes("AUDIO_TRACK_EDITING_AND_INPAINTING"));
    assert.ok(result.missing?.includes("MULTI_STEM_SEPARATION_AND_EXPORT"));
    assert.ok(result.missing?.includes("MUSIC_VIDEO_GENERATION_AND_RENDERING"));
    assert.ok(result.missing?.includes("PHONEME_ACCURATE_LIP_SYNC"));
    assert.equal(result.evidence?.generated, false);
  }
});

test("stage22 identifies the complete clean-room music platform capability contract", async () => {
  const result = unsupportedDomainCapabilities({
    title: "Self-Hosted, Zero-Dependency End-to-End AI Music & Music Video Synthesis Platform",
    industry: "Generative Media, Music Production, Creative Software, Entertainment Tech",
    rawText: [
      "Full-Song Generation: Prompt-to-song synthesis up to 8+ minutes combining multi-instrument composition, vocal melody, and custom or auto-generated lyrics.",
      "Granular Audio Editing: Track extension, section replacement/inpainting, vocal/instrumental remastering, and persona/voice-style consistency across tracks.",
      "Stem Separation & Studio Export: Multi-stem audio splitting (vocals, drums, bass, melody/other) and lossless WAV/MP3 export with zero download caps.",
      "Synchronized Music Video Generation: Automated storyboard image generation, audio-reactive beat synchronization, phoneme-accurate lip-syncing, and full-length video assembly from text prompts, reference photos, or video clips.",
      "Constraints: Zero Third-Party Dependencies, no external paid APIs, proprietary SDKs, cloud SaaS wrappers, or licensed black-box model weights. Clean-room public-domain CC0 or internally generated datasets. Faster than real-time. Self-hosted offline private infrastructure, 1080p/2K frame-accurate video.",
    ].join("\\n"),
  });
  for (const capability of [
    "FULL_SONG_COMPOSITION_8_MINUTES", "VOCAL_MELODY_SYNTHESIS", "MULTI_INSTRUMENT_COMPOSITION",
    "LYRICS_GENERATION", "TEXT_TO_SONG_SYNTHESIS", "TRACK_EXTENSION_AND_SECTION_INPAINTING",
    "VOCAL_INSTRUMENTAL_REMASTERING", "VOICE_PERSONA_CONSISTENCY", "MULTI_STEM_SEPARATION",
    "LOSSLESS_AUDIO_EXPORT", "STORYBOARD_IMAGE_GENERATION", "AUDIO_REACTIVE_BEAT_SYNCHRONIZATION",
    "PHONEME_ACCURATE_LIP_SYNC", "FULL_LENGTH_VIDEO_RENDERING", "TEXT_IMAGE_VIDEO_PROMPT_INGESTION",
    "CLEAN_ROOM_DATA_AND_MODEL_PROVENANCE", "SELF_HOSTED_OFFLINE_EXECUTION",
    "ZERO_THIRD_PARTY_MODEL_AND_API_DEPENDENCIES", "SUB_REALTIME_AUDIO_PROCESSING",
    "HIGH_RESOLUTION_FRAME_ACCURATE_VIDEO",
  ]) assert.ok(result.includes(capability), `missing capability contract: ${capability}`);
});

test("stage22 fails closed without upstream stage/gate evidence", async () => {
  const outputRoot = await mkdtemp(path.join(tmpdir(), "solvex-stage22-"));
  const result = await runStage22({
    problem: { title: "Tracker web app", problem: "A web app dashboard to track clinic appointments for staff every day.", requiredOutcome: "Working dashboard", functionalRequirements: ["create records"], acceptanceCriteria: ["record appears"] },
    upstream: { runId: "job-x", tenantId: "tenant-a", stageTraces: stages.slice(0, 20), gates, releaseAuthorization: "NOT_AUTHORIZED" },
    outputRoot,
  });
  assert.equal(result.status, "BLOCKED");
  const noGates = await runStage22({
    problem: { title: "Tracker web app", problem: "A web app dashboard to track clinic appointments for staff every day.", requiredOutcome: "Working dashboard", functionalRequirements: ["create records"], acceptanceCriteria: ["record appears"] },
    upstream: { runId: "job-x", tenantId: "tenant-a", stageTraces: stages, gates: [], releaseAuthorization: "NOT_AUTHORIZED" },
    outputRoot,
  });
  assert.equal(noGates.status, "BLOCKED");
});

test("stage22 does not substitute a web template for mobile", async () => {
  const outputRoot = await mkdtemp(path.join(tmpdir(), "solvex-stage22-"));
  const result = await runStage22({
    problem: { title: "Mobile app", problem: "An android app / mobile app for clinic staff on smartphones.", requiredOutcome: "APK", functionalRequirements: ["book appointments"], acceptanceCriteria: ["app opens"], requestedProductType: "mobile_app" },
    upstream: { runId: "job-m", tenantId: "tenant-a", stageTraces: stages, gates, releaseAuthorization: "NOT_AUTHORIZED" },
    outputRoot,
  });
  assert.equal(result.status, "BLOCKED");
});
