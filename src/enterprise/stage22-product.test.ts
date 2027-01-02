import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { extractEngineeringSpecFromText } from "./problem-intake-extraction.js";
import {
  engineeringSpecToUniversalProblem,
  MUSIC_VIDEO_REQUIRED_CAPABILITIES,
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

test("stage22 refuses a generic web scaffold for uploaded-audio and image music-video requirements", async () => {
  const outputRoot = await mkdtemp(path.join(tmpdir(), "solvex-stage22-video-"));
  const result = await runStage22({
    problem: {
      title: "Music Video Generator from Uploaded Audio and Images",
      industry: "Generative Media, Music Video Production, Creative Software, Entertainment Tech",
      problem: "Creators upload an existing audio track and one or more images, then need the system to create a finished music video synchronized to that audio.",
      requiredOutcome: "Produce a rendered music video from the user's uploaded audio and image files; do not compose or generate music.",
      functionalRequirements: ["upload existing audio", "upload one or more images", "analyze audio beats and sections", "sequence and animate images", "synchronize visuals to the existing audio", "render and export a finished MP4 video"],
      acceptanceCriteria: ["The exported video contains the exact uploaded audio track and user-provided images, synchronized on a video timeline."],
      constraints: ["Never generate or replace the music audio.", "Do not use third-party paid APIs or external SaaS models."],
    },
    upstream: { runId: "job-video", tenantId: "tenant-a", stageTraces: stages, gates, releaseAuthorization: "NOT_AUTHORIZED" },
    outputRoot,
  });
  assert.equal(result.status, "BLOCKED");
  if (result.status === "BLOCKED") {
    assert.ok(result.missing?.includes("UPLOADED_AUDIO_INGESTION"));
    assert.ok(result.missing?.includes("UPLOADED_IMAGE_INGESTION"));
    assert.ok(result.missing?.includes("AUDIO_VIDEO_TIMELINE_SYNCHRONIZATION"));
    assert.ok(result.missing?.includes("VIDEO_ENCODING_AND_RENDERING"));
    assert.equal(result.evidence?.generated, false);
  }
});

test("stage22 applies the complete fail-closed contract to broadly phrased music-video requests", () => {
  const result = unsupportedDomainCapabilities({
    title: "A platform for producing music videos",
    problem: "Creators need to turn their own media into finished visual releases.",
  });
  assert.deepEqual(result, [...MUSIC_VIDEO_REQUIRED_CAPABILITIES]);
});

test("stage22 identifies the required uploaded-audio music-video capability contract", async () => {
  const result = unsupportedDomainCapabilities({
    title: "Music Video Generator from Uploaded Audio and Images",
    industry: "Generative Media, Music Video Production",
    rawText: [
      "Users upload existing audio and one or more images. The system analyzes the audio duration, tempo, beats and sections.",
      "It plans a visual storyboard, sequences and animates uploaded images with motion and transitions.",
      "It synchronizes visual scenes to the original audio timeline and renders an MP4 music video.",
      "The product must support 1080p, aspect ratios, long-form rendering, upload validation and self-hosted offline processing.",
      "Never generate, compose, replace, remix, or synthesize music. Use the exact uploaded audio as the soundtrack.",
    ].join("\\n"),
  });
  for (const capability of [
    "UPLOADED_AUDIO_INGESTION", "UPLOADED_IMAGE_INGESTION",
    "AUDIO_DURATION_AND_METADATA_ANALYSIS", "BEAT_AND_SECTION_ANALYSIS",
    "IMAGE_SCENE_PLANNING", "IMAGE_MOTION_AND_TRANSITIONS",
    "AUDIO_VIDEO_TIMELINE_SYNCHRONIZATION", "VIDEO_ENCODING_AND_RENDERING",
    "OUTPUT_RESOLUTION_AND_ASPECT_RATIO", "LONG_FORM_RENDER_AND_RESUME",
    "UPLOAD_STORAGE_AND_VALIDATION", "SELF_HOSTED_VIDEO_PROCESSING",
  ]) assert.ok(result.includes(capability), `missing video capability contract: ${capability}`);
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
