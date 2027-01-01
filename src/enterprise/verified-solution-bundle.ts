import { createHash, createPublicKey, verify as verifyEd25519 } from "node:crypto";

export type BundleVerificationStatus = "VERIFIED_PASS" | "VERIFIED_FAIL" | "INTEGRITY_ONLY" | "PENDING";
export type BundleLicenseOption = "SINGLE_SEAT" | "SOURCE_BUYOUT" | "HOSTED_API";

export interface VerifiedSolutionBundleManifest {
  schema_version: "1.0.0";
  listing_id: string;
  version: string;
  created_at: string;
  title: string;
  category: string;
  problem_domain: {
    summary: string;
    input_formats: string[];
    output_formats: string[];
    architectural_approach?: string[];
    algorithms?: string[];
    memory_bytes?: number | null;
    external_dependencies?: string[];
  };
  technical_specs: {
    primary_language: string | null;
    frameworks?: string[];
    target_formats: string[];
    dependencies: string[];
    supported_platforms: string[];
    estimated_compute?: string | null;
  };
  verification: {
    status: BundleVerificationStatus;
    artifact_sha256: string | null;
    execution: "PASS" | "FAIL" | "NOT_EXECUTED";
    runtime_ms: number | null;
    test_suite: string | null;
    coverage_percent: number | null;
    resource_usage: Record<string, number | string | null> | null;
    proof_bundle_sha256: string | null;
    evidence_uri: string | null;
    signature: { algorithm: "Ed25519"; key_id: string; value: string } | null;
  };
  commercial: {
    license_options: BundleLicenseOption[];
    pricing_model: "ONE_TIME" | "USAGE" | "BUYOUT" | "CONTACT";
    price_usd: number | null;
  };
  delivery: {
    bundle_format: "SOLVEX_VERIFIED_SOLUTION_BUNDLE_V1";
    artifact_uri: string | null;
    files: Array<{ path: string; sha256: string; media_type: string }>;
  };
}

export function sha256BundleBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Structural validation only. This function does not authenticate signatures.
 * Any trust boundary accepting VERIFIED_PASS must call
 * verifyVerifiedSolutionBundleManifest with its independently governed key set.
 */
function assertVerifiedSolutionBundleManifestStructure(
  value: unknown,
): asserts value is VerifiedSolutionBundleManifest {
  if (!isRecord(value)) throw new TypeError("MANIFEST_MUST_BE_OBJECT");
  const root = value;
  exactKeys(root, ["schema_version", "listing_id", "version", "created_at", "title", "category", "problem_domain", "technical_specs", "verification", "commercial", "delivery"]);
  if (root.schema_version !== "1.0.0" ||
      !stringMatches(root.listing_id, /^pdx-sol-[0-9]{4,}$/) ||
      !stringMatches(root.version, /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/) ||
      !isDateTime(root.created_at) || !nonEmpty(root.title) || !nonEmpty(root.category)) {
    throw new TypeError("MANIFEST_IDENTITY_INVALID");
  }
  const problem = objectAt(root.problem_domain, "problem_domain");
  exactKeys(problem, ["summary", "input_formats", "output_formats"], ["architectural_approach", "algorithms", "memory_bytes", "external_dependencies"]);
  if (!nonEmpty(problem.summary) || !stringArray(problem.input_formats) || !stringArray(problem.output_formats)) {
    throw new TypeError("MANIFEST_PROBLEM_DOMAIN_INVALID");
  }
  if (problem.architectural_approach !== undefined && (!stringArray(problem.architectural_approach) || problem.architectural_approach.length > 8)) throw new TypeError("MANIFEST_APPROACH_INVALID");
  if (problem.algorithms !== undefined && !stringArray(problem.algorithms)) throw new TypeError("MANIFEST_ALGORITHMS_INVALID");
  if (problem.external_dependencies !== undefined && !stringArray(problem.external_dependencies)) throw new TypeError("MANIFEST_EXTERNAL_DEPENDENCIES_INVALID");
  if (problem.memory_bytes !== undefined && problem.memory_bytes !== null && !nonNegative(problem.memory_bytes)) throw new TypeError("MANIFEST_MEMORY_INVALID");

  const tech = objectAt(root.technical_specs, "technical_specs");
  exactKeys(tech, ["primary_language", "target_formats", "dependencies", "supported_platforms"], ["frameworks", "estimated_compute"]);
  if (!(tech.primary_language === null || nonEmpty(tech.primary_language)) ||
      !stringArray(tech.target_formats) || !stringArray(tech.dependencies) || !stringArray(tech.supported_platforms) ||
      (tech.frameworks !== undefined && !stringArray(tech.frameworks)) ||
      (tech.estimated_compute !== undefined && tech.estimated_compute !== null && typeof tech.estimated_compute !== "string")) {
    throw new TypeError("MANIFEST_TECHNICAL_SPECS_INVALID");
  }

  const verification = objectAt(root.verification, "verification");
  exactKeys(verification, ["status", "artifact_sha256", "execution", "runtime_ms", "test_suite", "coverage_percent", "proof_bundle_sha256", "evidence_uri", "signature"], ["resource_usage"]);
  if (!["VERIFIED_PASS", "VERIFIED_FAIL", "INTEGRITY_ONLY", "PENDING"].includes(String(verification.status)) ||
      ![ "PASS", "FAIL", "NOT_EXECUTED" ].includes(String(verification.execution)) ||
      !nullableHash(verification.artifact_sha256) || !nullableHash(verification.proof_bundle_sha256) ||
      !nullableNonNegative(verification.runtime_ms) || !nullablePercent(verification.coverage_percent) ||
      !(verification.test_suite === null || typeof verification.test_suite === "string") ||
      !(verification.evidence_uri === null || isUri(verification.evidence_uri))) {
    throw new TypeError("MANIFEST_VERIFICATION_INVALID");
  }
  if (verification.status === "VERIFIED_PASS" &&
      (verification.execution !== "PASS" || !isHash(verification.artifact_sha256) ||
       !isHash(verification.proof_bundle_sha256) || !isRecord(verification.signature))) {
    throw new TypeError("VERIFIED_PASS_REQUIRES_EXECUTION_ARTIFACT_PROOF_AND_SIGNATURE");
  }
  if (verification.status !== "VERIFIED_PASS" && verification.execution === "PASS" && !isHash(verification.artifact_sha256)) {
    throw new TypeError("EXECUTION_PASS_REQUIRES_ARTIFACT_DIGEST");
  }
  if (verification.signature !== null) {
    const signature = objectAt(verification.signature, "verification.signature");
    exactKeys(signature, ["algorithm", "key_id", "value"]);
    if (signature.algorithm !== "Ed25519" || !nonEmpty(signature.key_id) || !nonEmpty(signature.value)) throw new TypeError("MANIFEST_SIGNATURE_INVALID");
  }
  if (verification.resource_usage !== undefined && verification.resource_usage !== null && !isRecord(verification.resource_usage)) throw new TypeError("MANIFEST_RESOURCE_USAGE_INVALID");

  const commercial = objectAt(root.commercial, "commercial");
  exactKeys(commercial, ["license_options", "pricing_model", "price_usd"]);
  if (!Array.isArray(commercial.license_options) || commercial.license_options.length === 0 ||
      !commercial.license_options.every(x => ["SINGLE_SEAT", "SOURCE_BUYOUT", "HOSTED_API"].includes(String(x))) ||
      !["ONE_TIME", "USAGE", "BUYOUT", "CONTACT"].includes(String(commercial.pricing_model)) ||
      !(commercial.price_usd === null || nonNegative(commercial.price_usd))) throw new TypeError("MANIFEST_COMMERCIAL_INVALID");

  const delivery = objectAt(root.delivery, "delivery");
  exactKeys(delivery, ["bundle_format", "artifact_uri", "files"]);
  if (delivery.bundle_format !== "SOLVEX_VERIFIED_SOLUTION_BUNDLE_V1" ||
      !(delivery.artifact_uri === null || isUri(delivery.artifact_uri)) || !Array.isArray(delivery.files)) throw new TypeError("MANIFEST_DELIVERY_INVALID");
  const filePaths = new Set<string>();
  const directoryPaths = new Set<string>();
  for (const file of delivery.files) {
    const entry = objectAt(file, "delivery.files[]");
    exactKeys(entry, ["path", "sha256", "media_type"]);
    if (!isSafeBundlePath(entry.path) ||
        !isHash(entry.sha256) || !nonEmpty(entry.media_type)) throw new TypeError("MANIFEST_FILE_ENTRY_INVALID");

    // Archive extraction must be portable across case-insensitive and
    // Unicode-normalizing filesystems. Reject duplicate paths and file/directory
    // prefix collisions before any archive writer or extractor sees the list.
    const normalizedPath = entry.path.normalize("NFC").toLowerCase();
    const segments = normalizedPath.split("/");
    const ancestors: string[] = [];
    for (let index = 1; index < segments.length; index += 1) {
      ancestors.push(segments.slice(0, index).join("/"));
    }
    if (filePaths.has(normalizedPath) ||
        directoryPaths.has(normalizedPath) ||
        ancestors.some(parent => filePaths.has(parent))) {
      throw new TypeError("MANIFEST_FILE_PATH_COLLISION");
    }
    filePaths.add(normalizedPath);
    for (const parent of ancestors) directoryPaths.add(parent);
  }
}

export function assertVerifiedSolutionBundleManifest(
  value: unknown,
): asserts value is VerifiedSolutionBundleManifest {
  assertVerifiedSolutionBundleManifestStructure(value);
  if ((value as VerifiedSolutionBundleManifest).verification.status === "VERIFIED_PASS") {
    throw new TypeError("VERIFIED_PASS_REQUIRES_TRUSTED_SIGNATURE_VERIFICATION");
  }
}

export function getVerifiedSolutionBundleSigningPayload(value: unknown): string {
  if (!isRecord(value) || !isRecord(value.verification)) {
    throw new TypeError("MANIFEST_VERIFICATION_INVALID");
  }
  const unsignedManifest = {
    ...value,
    verification: { ...value.verification, signature: null },
  };
  return "SOLVEX_VERIFIED_SOLUTION_BUNDLE_V1" + String.fromCharCode(10) + canonicalJson(unsignedManifest);
}

export function verifyVerifiedSolutionBundleManifest(
  value: unknown,
  trustedPublicKeys: Readonly<Record<string, string>>,
): asserts value is VerifiedSolutionBundleManifest {
  assertVerifiedSolutionBundleManifestStructure(value);
  const manifest = value as VerifiedSolutionBundleManifest;
  const signature = manifest.verification.signature;
  if (manifest.verification.status === "VERIFIED_PASS" && signature === null) {
    throw new TypeError("VERIFIED_PASS_SIGNATURE_REQUIRED");
  }
  if (signature === null) return;
  const publicKeyPem = Object.hasOwn(trustedPublicKeys, signature.key_id) ? trustedPublicKeys[signature.key_id] : undefined;
  if (typeof publicKeyPem !== "string" || publicKeyPem.length === 0) {
    throw new TypeError("BUNDLE_SIGNING_KEY_NOT_TRUSTED");
  }
  const publicKey = createPublicKey(publicKeyPem);
  if (publicKey.asymmetricKeyType !== "ed25519") {
    throw new TypeError("BUNDLE_SIGNING_KEY_MUST_BE_ED25519");
  }
  const signatureBytes = Buffer.from(signature.value, "base64url");
  if (signatureBytes.length !== 64 || signatureBytes.toString("base64url") !== signature.value) {
    throw new TypeError("BUNDLE_SIGNATURE_ENCODING_INVALID");
  }
  const signedBytes = Buffer.from(getVerifiedSolutionBundleSigningPayload(manifest), "utf8");
  if (!verifyEd25519(null, signedBytes, publicKey, signatureBytes)) {
    throw new TypeError("BUNDLE_SIGNATURE_VERIFICATION_FAILED");
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("MANIFEST_NON_FINITE_NUMBER");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return "{" + keys.map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  throw new TypeError("MANIFEST_NOT_CANONICAL_JSON");
}

function isSafeBundlePath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024 ||
      value.startsWith("/") || value.includes("\\") || value.includes(":") ||
      /[\x00-\x1f\x7f]/.test(value) || /%2e/i.test(value)) return false;
  const segments = value.split("/");
  if (segments.some(segment =>
    segment.length === 0 || segment === "." || segment === ".." ||
    segment.endsWith(".") || segment.endsWith(" ") ||
    /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(segment)
  )) return false;
  return true;
}

function isRecord(value: unknown): value is Record<string, any> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function objectAt(value: unknown, field: string): Record<string, any> {
  if (!isRecord(value)) throw new TypeError(`MANIFEST_${field.toUpperCase()}_MUST_BE_OBJECT`);
  return value;
}
function exactKeys(value: Record<string, any>, required: string[], optional: string[] = []): void {
  const allowed = new Set([...required, ...optional]);
  const ownKeys = Reflect.ownKeys(value);
  if (required.some(key => !Object.prototype.propertyIsEnumerable.call(value, key)) ||
      ownKeys.some(key => typeof key !== 'string' || !allowed.has(key))) throw new TypeError("MANIFEST_KEYS_INVALID");
}
function nonEmpty(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
function stringMatches(value: unknown, pattern: RegExp): value is string { return typeof value === "string" && pattern.test(value); }
function stringArray(value: unknown): value is string[] { return Array.isArray(value) && value.every(nonEmpty) && new Set(value).size === value.length; }
function nonNegative(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) && value >= 0; }
function nullableNonNegative(value: unknown): boolean { return value === null || nonNegative(value); }
function nullablePercent(value: unknown): boolean { return value === null || (nonNegative(value) && value <= 100); }
function isHash(value: unknown): value is string { return stringMatches(value, /^[a-f0-9]{64}$/); }
function nullableHash(value: unknown): boolean { return value === null || isHash(value); }
function isDateTime(value: unknown): boolean { return typeof value === "string" && !Number.isNaN(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value); }
function isUri(value: unknown): value is string {
  try {
    const parsed = new URL(String(value));
    return parsed.protocol === "https:" && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch { return false; }
}
