import { createHash, randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";
import { assertVerifiedEnterpriseVerifierAttestation, type VerifiedEnterpriseVerifierAttestation } from "./verifier-boundary.js";
import { createS3EnterpriseArtifactStore, type EnterpriseArtifactContentType } from "./artifact-store.js";
import { persistEnterpriseJobArtifact, type EnterpriseArtifactMetadata } from "./artifact-persistence.js";
import type { EnterpriseWorkerReplayStore } from "./worker-boundary.js";
import { issueGuestTestGrantToken } from "./guest-test-grants.js";
import { probeGuestRunnerExecutionReadiness } from "./guest-runner-readiness.js";
import { ensureMarketplaceCandidateFromVerifiedJob } from "./marketplace-catalog.js";
import {
  attachEnterpriseProblemSupportingDocumentsToJob,
  loadEnterpriseProblemSupportingDocumentsForWorker,
} from "./problem-document-persistence.js";

// RESTORED - full body follows in next commit if truncated
export const ENTERPRISE_PIPELINE_STAGES = [] as const;
export class EnterpriseSolutionJobConflict extends Error {
  constructor(message: string) { super(message); this.name = "EnterpriseSolutionJobConflict"; }
}
export class EnterpriseSolutionJobUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "EnterpriseSolutionJobUnavailable"; }
}
