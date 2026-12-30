import type { createHash } from "node:crypto";

export type ProvenanceSourceKind =
  | "PUBLIC_REPOSITORY"
  | "PUBLIC_RELEASE"
  | "PUBLIC_DOCUMENTATION"
  | "PUBLIC_ANNOUNCEMENT"
  | "PUBLIC_REGISTRY"
  | "PUBLIC_FILING"
  | "PUBLIC_ARCHIVE"
  | "PUBLIC_PROCUREMENT";

export type EvidenceAssessment =
  | "SOURCE_CAPTURED"
  | "SOURCE_CORROBORATED"
  | "FACT_REVIEW_REQUIRED"
  | "RIGHTS_REVIEW_REQUIRED"
  | "HUMAN_REVIEWED";

export interface ProvenanceSource {
  sourceId: string;
  kind: ProvenanceSourceKind;
  canonicalUrl: string;
  publisher: string;
  publisherOrganizationId?: string;
}

export interface ProvenanceEventInput {
  eventId: string;
  subjectId: string;
  title: string;
  description?: string;
  eventType: string;
  occurredAt?: string;
  publishedAt?: string;
  observedAt: string;
  source: ProvenanceSource;
  sourceContentSha256: string;
  sourceSnapshotRef?: string;
  facts?: Record<string, string | number | boolean | null>;
}

export interface ProvenanceEvent extends ProvenanceEventInput {
  normalizedOccurredAt: string | null;
  datePrecision: "EXACT" | "PUBLISHED_ONLY" | "OBSERVED_ONLY" | "UNKNOWN";
  evidenceAssessment: EvidenceAssessment;
  eventRecordSha256: string;
}

export interface TimelineConflict {
  eventIds: string[];
  reason: "CONTRADICTORY_DATES" | "MISSING_EVENT_DATE" | "DUPLICATE_EVENT_CANDIDATE";
  detail: string;
}

export interface TimelineReconstruction {
  subjectId: string;
  events: ProvenanceEvent[];
  conflicts: TimelineConflict[];
  chronology: "PARTIAL" | "CONFLICTED" | "ORDERED";
}

export interface ProvenanceSourceAdapter {
  readonly kind: ProvenanceSourceKind;
  discover(input: { query: string; cursor?: string }): Promise<{
    records: ProvenanceEventInput[];
    nextCursor?: string;
  }>;
}

/** Adapter implementations must enforce provider terms, rate limits, and public-access boundaries. */
export interface ProvenanceSourcePolicy {
  allowedHosts: readonly string[];
  maxRecordsPerRun: number;
  minimumRequestIntervalMs: number;
  allowArchivedSnapshots: boolean;
}
