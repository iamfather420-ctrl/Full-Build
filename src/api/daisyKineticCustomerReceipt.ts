function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Customer view of a real Kinetic result. Internal tether graphs and JIT source stay out. */
export function projectKineticResultForCustomer(status: number, body: Record<string, unknown>) {
  const execution = asRecord(body.paradoxExecution);
  const verification = asRecord(body.verification);
  const authorization = asRecord(body.authorization);
  const integrity = asRecord(body.integrity);
  const sandbox = asRecord(body.sandboxVerification);
  const remote = asRecord(body.remoteVerifier);
  const problemId = typeof body.problemId === "string" ? body.problemId : null;
  const solutionGenerated = status === 200 && problemId !== null;
  return {
    success: status === 200 && body.success === true,
    orchestrated: true,
    engine: "CANONICAL_KINETIC_PROBLEM_LIFECYCLE",
    state: typeof body.state === "string" ? body.state : null,
    status: typeof body.status === "string" ? body.status : null,
    problemId,
    solutionGenerated,
    jitGenerated: solutionGenerated && asRecord(body.jitArtifact) !== null,
    jitReleased: false,
    releaseAuthorized: false,
    marketplaceAdmission: "HUMAN_APPROVAL_REQUIRED",
    humanApprovalRecorded: false,
    paradoxExecution: execution ? {
      status: execution.status ?? null,
      tenantId: execution.tenantId ?? null,
      activatedParadoxIds: Array.isArray(execution.activatedParadoxIds) ? execution.activatedParadoxIds : [],
      executedParadoxIds: Array.isArray(execution.executedParadoxIds) ? execution.executedParadoxIds : [],
      failedParadoxIds: Array.isArray(execution.failedParadoxIds) ? execution.failedParadoxIds : [],
      verification: execution.verification ?? null,
      releaseAuthorization: execution.releaseAuthorization ?? null,
    } : null,
    verification: verification ? {
      status: verification.status ?? null,
      factualVerification: verification.factualVerification ?? null,
      releaseAuthorization: verification.releaseAuthorization ?? null,
      attestation: verification.attestation ?? null,
    } : null,
    authorization: {
      distribution: authorization?.distribution ?? "BLOCKED",
      humanAuthorization: authorization?.humanAuthorization ?? "NOT_RECORDED",
      productionExecution: authorization?.productionExecution ?? "NOT_AUTHORIZED",
    },
    sandboxAccepted: sandbox?.accepted === true,
    independentVerifierStatus: typeof remote?.status === "string" ? remote.status : "NOT_REPORTED",
    evidence: problemId ? {
      problemId,
      problemSha256: typeof integrity?.problemSha256 === "string" ? integrity.problemSha256 : null,
      manifestSha256: typeof integrity?.manifestSha256 === "string" ? integrity.manifestSha256 : null,
      signatureStatus: typeof integrity?.signatureStatus === "string" ? integrity.signatureStatus : null,
    } : null,
  };
}
