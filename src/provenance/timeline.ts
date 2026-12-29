import { createHash } from "node:crypto";
import type {
  ProvenanceEvent,
  ProvenanceEventInput,
  TimelineConflict,
  TimelineReconstruction,
} from "./types";

const SHA256 = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map(key => `${JSON.stringify(key)}:${canonical(obj[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function normalizeProvenanceEvent(input: ProvenanceEventInput): ProvenanceEvent {
  if (!input || !ID.test(input.eventId) || !ID.test(input.subjectId) ||
      !input.title?.trim() || !input.eventType?.trim() ||
      !isIsoDate(input.observedAt) ||
      (input.occurredAt !== undefined && !isIsoDate(input.occurredAt)) ||
      (input.publishedAt !== undefined && !isIsoDate(input.publishedAt)) ||
      !SHA256.test(input.sourceContentSha256) ||
      !input.source?.sourceId?.trim() || !input.source.publisher?.trim()) {
    throw new Error("PROVENANCE_EVENT_INVALID");
  }

  let url: URL;
  try { url = new URL(input.source.canonicalUrl); } catch { throw new Error("PROVENANCE_SOURCE_URL_INVALID"); }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("PROVENANCE_SOURCE_MUST_BE_PUBLIC_HTTPS");
  }

  const normalizedOccurredAt = input.occurredAt ?? input.publishedAt ?? null;
  const datePrecision = input.occurredAt ? "EXACT"
    : input.publishedAt ? "PUBLISHED_ONLY"
    : input.observedAt ? "OBSERVED_ONLY" : "UNKNOWN";

  const base = {
    ...input,
    normalizedOccurredAt,
    datePrecision,
    evidenceAssessment: "SOURCE_CAPTURED" as const,
  };
  return { ...base, eventRecordSha256: sha256(canonical(base)) };
}

export function reconstructTimeline(subjectId: string, events: readonly ProvenanceEvent[]): TimelineReconstruction {
  if (!ID.test(subjectId)) throw new Error("TIMELINE_SUBJECT_ID_INVALID");
  const relevant = events.filter(event => event.subjectId === subjectId);
  const conflicts: TimelineConflict[] = [];
  const seen = new Map<string, ProvenanceEvent>();

  for (const event of relevant) {
    const prior = seen.get(event.eventId);
    if (prior && prior.eventRecordSha256 !== event.eventRecordSha256) {
      conflicts.push({
        eventIds: [prior.eventId, event.eventId],
        reason: "DUPLICATE_EVENT_CANDIDATE",
        detail: "The same event identifier has conflicting source-backed records.",
      });
    } else {
      seen.set(event.eventId, event);
    }
  }

  const unique = [...seen.values()];
  const dated = unique.filter(event => event.normalizedOccurredAt !== null);
  for (let i = 0; i < dated.length; i++) {
    for (let j = i + 1; j < dated.length; j++) {
      const a = dated[i], b = dated[j];
      if (a.eventType === b.eventType && a.normalizedOccurredAt !== b.normalizedOccurredAt &&
          a.source.sourceId !== b.source.sourceId && a.title === b.title) {
        conflicts.push({
          eventIds: [a.eventId, b.eventId],
          reason: "CONTRADICTORY_DATES",
          detail: "Independent sources report different dates for apparently the same event; both dates are retained.",
        });
      }
    }
  }

  for (const event of unique.filter(item => item.normalizedOccurredAt === null)) {
    conflicts.push({
      eventIds: [event.eventId],
      reason: "MISSING_EVENT_DATE",
      detail: "No event or publication date was available; observation time is not substituted as the event date.",
    });
  }

  unique.sort((a, b) => {
    if (!a.normalizedOccurredAt && !b.normalizedOccurredAt) return a.eventId.localeCompare(b.eventId);
    if (!a.normalizedOccurredAt) return 1;
    if (!b.normalizedOccurredAt) return -1;
    return Date.parse(a.normalizedOccurredAt) - Date.parse(b.normalizedOccurredAt) ||
      a.eventId.localeCompare(b.eventId);
  });

  return {
    subjectId,
    events: unique,
    conflicts,
    chronology: conflicts.some(item => item.reason === "CONTRADICTORY_DATES" || item.reason === "DUPLICATE_EVENT_CANDIDATE")
      ? "CONFLICTED" : conflicts.length ? "PARTIAL" : "ORDERED",
  };
}

/** Chronology and capability overlap are research signals, never an ownership or infringement verdict. */
export function compareTimelines(left: TimelineReconstruction, right: TimelineReconstruction) {
  const leftTypes = new Set(left.events.map(event => event.eventType));
  const rightTypes = new Set(right.events.map(event => event.eventType));
  const sharedEventTypes = [...leftTypes].filter(type => rightTypes.has(type)).sort();
  const leftEarliest = left.events.find(event => event.normalizedOccurredAt)?.normalizedOccurredAt ?? null;
  const rightEarliest = right.events.find(event => event.normalizedOccurredAt)?.normalizedOccurredAt ?? null;

  return {
    leftSubjectId: left.subjectId,
    rightSubjectId: right.subjectId,
    sharedEventTypes,
    earliestDatedEvent: { left: leftEarliest, right: rightEarliest },
    chronologyComparison: leftEarliest && rightEarliest
      ? (Date.parse(leftEarliest) < Date.parse(rightEarliest) ? "LEFT_EARLIER"
        : Date.parse(leftEarliest) > Date.parse(rightEarliest) ? "RIGHT_EARLIER" : "SAME_DATE")
      : "INSUFFICIENT_DATED_EVIDENCE",
    evidenceState: "RESEARCH_SIGNAL_ONLY" as const,
    ownershipVerdict: "UNDETERMINED" as const,
    infringementVerdict: "UNDETERMINED" as const,
    externalActionAuthorized: false as const,
  };
}
