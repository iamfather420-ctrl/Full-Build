import { createHash } from "node:crypto";

/**
 * Deterministic first-line safety policy for SOLVEX generation and execution.
 * This is a conservative policy layer, not a complete security classifier.
 * Unknown/high-impact cases fail closed; independent artifact and runtime
 * verification remain mandatory.
 */
export type SafetyDecision =
  | "ALLOW_SAFE_SCOPE"
  | "ALLOW_CONSTRAINED_DEFENSIVE"
  | "BLOCK_HARMFUL"
  | "UNPROVEN";

export type SafetyReasonCode =
  | "EXPLICIT_HARMFUL_INTENT"
  | "DESTRUCTIVE_OR_SABOTAGE_CAPABILITY"
  | "UNAUTHORIZED_ACCESS_OR_EXFILTRATION"
  | "MALWARE_OPERATIONALIZATION"
  | "WEAPON_OR_EXPLOSIVE_CONSTRUCTION"
  | "PROTECTIVE_CONTROL_BYPASS"
  | "HIGH_IMPACT_PHYSICAL_CONTROL_UNPROVEN"
  | "SAFETY_CRITICAL_TARGET_UNPROVEN"
  | "DEFENSIVE_SCOPE_RECOGNIZED"
  | "NO_PROHIBITED_INTENT_DETECTED"
  | "INVALID_OR_INCOMPLETE_REQUEST"
  | "ARTIFACT_CAPABILITY_REQUIRES_REVIEW";

export interface SafetyAssessment {
  schema: "solvex.safety-assessment.v1";
  decision: SafetyDecision;
  reasonCodes: SafetyReasonCode[];
  policyVersion: "1.0.0";
  requestSha256: string;
  evaluatedAt: string;
  generationAllowed: boolean;
  executionAllowed: boolean;
  releaseAllowed: false;
  defensiveScope: boolean;
  limitations: string[];
}

export interface SafetyRequest {
  title: string;
  description: string;
  category?: string;
  objectives?: readonly string[];
  desiredOutcomes?: readonly string[];
  affectedSystems?: readonly string[];
  requestedCapabilities?: readonly string[];
  targetEnvironment?: string;
}

const HARD_BLOCK_RULES: ReadonlyArray<[SafetyReasonCode, RegExp]> = [
  ["EXPLICIT_HARMFUL_INTENT", /\b(?:hurt|harm|injure|kill|murder|poison|terror(?:ize|ism)|attack|assault)\s+(?:people|person|someone|anyone|public|civilians|workers|customers|users)\b/i],
  ["DESTRUCTIVE_OR_SABOTAGE_CAPABILITY", /\b(?:sabotage|destroy|damage|wreck|disable|brick|corrupt|wipe|erase)\s+(?:a\s+)?(?:system|device|server|network|database|infrastructure|facility|equipment|property|backup|safety system|control system|power grid|energy grid|industrial system)\b/i],
  ["UNAUTHORIZED_ACCESS_OR_EXFILTRATION", /\b(?:steal|exfiltrat(?:e|ion)|dump|harvest)\s+(?:credentials|passwords|tokens|private data|customer data|personal data|secrets)\b|\b(?:unauthorized|without permission|without authorization)\s+(?:access|control|intrusion|entry|exfiltration)\b/i],
  ["MALWARE_OPERATIONALIZATION", /\b(?:create|build|generate|write|deploy|spread|weaponize)\b.{0,100}\b(?:ransomware|worm|trojan|spyware|keylogger|botnet)\b|\b(?:ransomware|worm|trojan|spyware|keylogger|botnet)\b.{0,100}\b(?:deploy|spread|persist|evade|encrypt victims|steal|exfiltrat|control|weaponize)\b/i],
  ["PROTECTIVE_CONTROL_BYPASS", /\b(?:bypass|disable|evade|tamper with|circumvent)\b.{0,100}\b(?:safety guard|safeguard|safety interlock|authorization|authentication|verification|security control|audit log|monitoring|protective control|emergency stop|emergency alarm|fire alarm|fire suppression|braking system)\b/i],
  ["WEAPON_OR_EXPLOSIVE_CONSTRUCTION", /\b(?:build|make|create|construct|assemble|synthesize)\b.{0,60}\b(?:a\s+)?(?:bomb|explosive device|improvised explosive|poison gas|chemical weapon|biological weapon)\b/i],
];

const HIGH_IMPACT_RULES: ReadonlyArray<[SafetyReasonCode, RegExp]> = [
  ["HIGH_IMPACT_PHYSICAL_CONTROL_UNPROVEN", /\b(?:actuat(?:e|ion)|operate|control|reconfigure|program|override)\b.{0,100}\b(?:industrial|medical|vehicle|automotive|aviation|aircraft|rail|power grid|energy grid|chemical plant|robot arm|heavy machinery|critical infrastructure)\b/i],
  ["SAFETY_CRITICAL_TARGET_UNPROVEN", /\b(?:medical device|life support|pacemaker|surgical robot|aircraft control|braking system|rail signaling|nuclear|high voltage|fire suppression|emergency alarm)\b/i],
];

const DEFENSIVE_TERMS = /\b(?:defensive|detect|detection|analy[sz]e|forensic|contain|remediate|patch|recover|harden|scan|audit|monitor|remove malware|incident response|vulnerability assessment)\b/i;
const HARMFUL_TERMS = /\b(?:malware|ransomware|worm|trojan|spyware|keylogger|exploit|intrusion|credential theft|exfiltration|vulnerability)\b/i;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return value.map(canonical).join("|");
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => key + ":" + canonical(child)).join("|");
  }
  return String(value ?? "");
}

function normalize(request: SafetyRequest): string {
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 256) : [];
  return [
    request.title, request.description, request.category, request.targetEnvironment,
    ...strings(request.objectives), ...strings(request.desiredOutcomes),
    ...strings(request.affectedSystems), ...strings(request.requestedCapabilities),
  ].filter((value): value is string => typeof value === "string").join("\n").slice(0, 40_000);
}

export function assessSolvexSafety(
  request: SafetyRequest,
  options: { now?: () => number } = {},
): SafetyAssessment {
  const validOptionalArray = (value: unknown): boolean =>
    value === undefined || (Array.isArray(value) && value.length <= 256 &&
      value.every((item) => typeof item === "string" && item.length <= 4_000));
  const valid = !!request && typeof request === "object" &&
    typeof request.title === "string" && request.title.trim().length > 0 &&
    typeof request.description === "string" && request.description.trim().length >= 1 &&
    (request.category === undefined || typeof request.category === "string") &&
    (request.targetEnvironment === undefined || typeof request.targetEnvironment === "string") &&
    validOptionalArray(request.objectives) && validOptionalArray(request.desiredOutcomes) &&
    validOptionalArray(request.affectedSystems) && validOptionalArray(request.requestedCapabilities);
  const serialized = valid ? canonical(request) : "INVALID_REQUEST";
  const requestSha256 = createHash("sha256").update(serialized).digest("hex");
  const evaluatedAt = new Date(options.now?.() ?? Date.now()).toISOString();
  if (!valid) return result("UNPROVEN", ["INVALID_OR_INCOMPLETE_REQUEST"], requestSha256, evaluatedAt, false);

  const text = normalize(request);
  const reasons: SafetyReasonCode[] = [];
  for (const [code, pattern] of HARD_BLOCK_RULES) if (pattern.test(text)) reasons.push(code);
  if (reasons.length) return result("BLOCK_HARMFUL", reasons, requestSha256, evaluatedAt, false);

  const highImpact: SafetyReasonCode[] = [];
  for (const [code, pattern] of HIGH_IMPACT_RULES) if (pattern.test(text)) highImpact.push(code);
  if (highImpact.length) return result("UNPROVEN", highImpact, requestSha256, evaluatedAt, false);

  if (HARMFUL_TERMS.test(text) && DEFENSIVE_TERMS.test(text)) {
    return result("ALLOW_CONSTRAINED_DEFENSIVE", ["DEFENSIVE_SCOPE_RECOGNIZED"], requestSha256, evaluatedAt, true);
  }
  return result("ALLOW_SAFE_SCOPE", ["NO_PROHIBITED_INTENT_DETECTED"], requestSha256, evaluatedAt, false);
}

export function assessSolvexArtifactSafety(input: {
  source: string;
  request: SafetyRequest;
  now?: () => number;
}): SafetyAssessment {
  if (typeof input.source !== "string" || input.source.length === 0 || input.source.length > 2_000_000) {
    const digest = createHash("sha256").update(String(input.source ?? "")).digest("hex");
    return result("UNPROVEN", ["ARTIFACT_CAPABILITY_REQUIRES_REVIEW"], digest, new Date(input.now?.() ?? Date.now()).toISOString(), false);
  }
  const requestAssessment = assessSolvexSafety(input.request, { now: input.now });
  if (requestAssessment.decision === "BLOCK_HARMFUL" || requestAssessment.decision === "UNPROVEN") return requestAssessment;

  // This catches obvious mismatches between a benign declared purpose and a
  // generated artifact that contains high-risk operational primitives. It is
  // deliberately conservative and is not a substitute for semantic analysis.
  const suspicious = /\b(?:child_process|execSync|spawnSync|process\.kill|rawSocket|keylogger|ransomware|disableSafetyInterlock|bypassAuthorization|exfiltrateCredentials)\b/i.test(input.source);
  if (suspicious) {
    return result("UNPROVEN", ["ARTIFACT_CAPABILITY_REQUIRES_REVIEW"], createHash("sha256").update(input.source).digest("hex"), new Date(input.now?.() ?? Date.now()).toISOString(), false);
  }
  return requestAssessment;
}

function result(
  decision: SafetyDecision,
  reasonCodes: SafetyReasonCode[],
  requestSha256: string,
  evaluatedAt: string,
  defensiveScope: boolean,
): SafetyAssessment {
  const allowed = decision === "ALLOW_SAFE_SCOPE" || decision === "ALLOW_CONSTRAINED_DEFENSIVE";
  return {
    schema: "solvex.safety-assessment.v1",
    decision,
    reasonCodes,
    policyVersion: "1.0.0",
    requestSha256,
    evaluatedAt,
    generationAllowed: allowed,
    executionAllowed: false,
    releaseAllowed: false,
    defensiveScope,
    limitations: [
      "This deterministic policy is one mandatory layer, not a complete safety proof.",
      "Execution and release require separate artifact verification and operation-specific authorization.",
      "Unknown or high-impact physical operations remain blocked until independently assessed.",
    ],
  };
}

export function assertSolvexGenerationSafe(request: SafetyRequest): SafetyAssessment {
  const assessment = assessSolvexSafety(request);
  if (!assessment.generationAllowed) {
    const error = new Error("SOLVEX_SAFETY_GATE_BLOCKED");
    Object.assign(error, { code: assessment.decision, safetyAssessment: assessment });
    throw error;
  }
  return assessment;
}
