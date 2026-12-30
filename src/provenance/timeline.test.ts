import assert from "node:assert/strict";
import test from "node:test";
import { compareTimelines, normalizeProvenanceEvent, reconstructTimeline } from "./timeline";

const hash = "a".repeat(64);
function event(overrides: Record<string, unknown> = {}) {
  return normalizeProvenanceEvent({
    eventId: "event-1", subjectId: "solvex", title: "Initial public release",
    eventType: "RELEASE", occurredAt: "2026-01-02T00:00:00.000Z",
    observedAt: "2026-01-03T00:00:00.000Z", sourceContentSha256: hash,
    source: { sourceId: "source-1", kind: "PUBLIC_REPOSITORY", canonicalUrl: "https://github.com/example/repo", publisher: "Example" },
    ...overrides,
  } as any);
}

test("normalizes dated events and hashes the complete normalized record", () => {
  const result = event();
  assert.equal(result.normalizedOccurredAt, "2026-01-02T00:00:00.000Z");
  assert.equal(result.datePrecision, "EXACT");
  assert.equal(result.eventRecordSha256.length, 64);
});

test("rejects non-HTTPS and credential-bearing source URLs", () => {
  assert.throws(() => event({ source: { sourceId: "s", kind: "PUBLIC_REPOSITORY", canonicalUrl: "http://example.com", publisher: "Example" } }), /PROVENANCE_SOURCE_MUST_BE_PUBLIC_HTTPS/);
  assert.throws(() => event({ source: { sourceId: "s", kind: "PUBLIC_REPOSITORY", canonicalUrl: "https://user:pass@example.com", publisher: "Example" } }), /PROVENANCE_SOURCE_MUST_BE_PUBLIC_HTTPS/);
});

test("keeps undated events separate instead of inventing an event date from observation time", () => {
  const undated = event({ eventId: "event-2", occurredAt: undefined, publishedAt: undefined });
  const timeline = reconstructTimeline("solvex", [undated]);
  assert.equal(timeline.events[0].normalizedOccurredAt, null);
  assert.equal(timeline.events[0].datePrecision, "OBSERVED_ONLY");
  assert.equal(timeline.chronology, "PARTIAL");
  assert.equal(timeline.conflicts[0].reason, "MISSING_EVENT_DATE");
});

test("retains contradictory dates from separate sources and marks chronology conflicted", () => {
  const first = event();
  const second = event({
    eventId: "event-2", occurredAt: "2026-02-02T00:00:00.000Z",
    source: { sourceId: "source-2", kind: "PUBLIC_DOCUMENTATION", canonicalUrl: "https://example.org/history", publisher: "Other" },
  });
  const timeline = reconstructTimeline("solvex", [second, first]);
  assert.equal(timeline.events[0].eventId, "event-1");
  assert.equal(timeline.chronology, "CONFLICTED");
  assert.ok(timeline.conflicts.some(item => item.reason === "CONTRADICTORY_DATES"));
});

test("comparison reports shared event classes but never asserts copying, ownership, or authorizes action", () => {
  const left = reconstructTimeline("solvex", [event()]);
  const right = reconstructTimeline("other", [event({
    eventId: "other-1", subjectId: "other",
    occurredAt: "2026-03-02T00:00:00.000Z",
  })]);
  const result = compareTimelines(left, right);
  assert.deepEqual(result.sharedEventTypes, ["RELEASE"]);
  assert.equal(result.chronologyComparison, "LEFT_EARLIER");
  assert.equal(result.ownershipVerdict, "UNDETERMINED");
  assert.equal(result.infringementVerdict, "UNDETERMINED");
  assert.equal(result.externalActionAuthorized, false);
});
