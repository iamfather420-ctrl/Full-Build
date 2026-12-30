import { sha256Hex } from "./marketplace-canonical.js";
import type { IsolatedExecutionReceipt } from "./marketplace-isolated-execution.js";

export interface ProductCheckResult {
  name: string;
  mandatory: boolean;
  passed: boolean;
  detail: string;
}

export interface ProductCheckReport {
  passed: boolean;
  checks: ProductCheckResult[];
  sbom: { format: string; components: Array<{ name: string; sha256: string; sizeBytes: number }> };
  secretsFound: string[];
}

const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "aws_access_key", pattern: /AKIA[0-9A-Z]{16}/ },
  { name: "private_key", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "generic_api_key", pattern: /\b(api[_-]?key|secret[_-]?key|access[_-]?token)\b\s*[:=]\s*['\"][A-Za-z0-9_\-]{16,}/i },
];

const PERMISSION_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "child_process", pattern: /\bchild_process\b/ },
  { name: "filesystem_write", pattern: /\b(writeFile|appendFile|createWriteStream|unlinkSync)\b/ },
  { name: "network_client", pattern: /\b(fetch|XMLHttpRequest|net\.connect|http\.request)\b/ },
  { name: "eval", pattern: /\beval\s*\(|new Function\s*\(/ },
];

export function runMarketplaceProductChecks(input: {
  bytes: Uint8Array;
  expectedSha256: string;
  format: string;
  execution: IsolatedExecutionReceipt;
}): ProductCheckReport {
  const text = Buffer.from(input.bytes).toString("utf8");
  const digest = sha256Hex(input.bytes);
  const checks: ProductCheckResult[] = [];

  checks.push({
    name: "sha256_integrity",
    mandatory: true,
    passed: digest === input.expectedSha256,
    detail: digest === input.expectedSha256 ? "Artifact bytes match the recorded SHA-256." : "Artifact bytes do not match the recorded SHA-256.",
  });

  checks.push({
    name: "isolated_execution",
    mandatory: true,
    passed: input.execution.executed === true && input.execution.artifactSha256 === digest,
    detail: input.execution.executed
      ? `Executed in ${input.execution.runtime}.`
      : (input.execution.error ?? "Isolated execution did not succeed."),
  });

  const secretsFound = SECRET_PATTERNS.filter(item => item.pattern.test(text)).map(item => item.name);
  checks.push({
    name: "secrets_scan",
    mandatory: true,
    passed: secretsFound.length === 0,
    detail: secretsFound.length === 0 ? "No secret patterns were found." : `Secret patterns found: ${secretsFound.join(", ")}.`,
  });

  const permissionHits = PERMISSION_PATTERNS.filter(item => item.pattern.test(text)).map(item => item.name);
  checks.push({
    name: "permissions_scan",
    mandatory: true,
    passed: permissionHits.length === 0,
    detail: permissionHits.length === 0 ? "No forbidden permission patterns were found." : `Forbidden patterns: ${permissionHits.join(", ")}.`,
  });

  checks.push({
    name: "functional_result",
    mandatory: true,
    passed: input.execution.executed && input.execution.result !== undefined,
    detail: input.execution.executed ? "Isolated execution returned a recorded result." : "Functional execution did not produce a result.",
  });

  checks.push({
    name: "dependency_pattern_scan",
    mandatory: true,
    passed: !/\b(node_modules|curl\s+\|)/.test(text),
    detail: "Local dependency/pattern scan completed. No external vulnerability database is configured; this check does not claim a CVE inventory.",
  });

  const sbom = {
    format: "SOLVEX_LOCAL_SBOM_V1",
    components: [{
      name: input.format,
      sha256: digest,
      sizeBytes: input.bytes.byteLength,
    }],
  };
  checks.push({
    name: "sbom",
    mandatory: true,
    passed: sbom.components.length === 1 && sbom.components[0].sha256 === digest,
    detail: "SBOM lists the exact artifact digest and size.",
  });

  return {
    passed: checks.filter(check => check.mandatory).every(check => check.passed),
    checks,
    sbom,
    secretsFound,
  };
}
