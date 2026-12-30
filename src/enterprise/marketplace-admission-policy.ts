import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface MarketplaceLicensePolicy {
  classId: string;
  label: string;
  spdxOrText: string;
}

export interface MarketplaceAdmissionPolicy {
  schema: "SOLVEX_MARKETPLACE_ADMISSION_POLICY_V1";
  pricingPolicyPath: string;
  license: MarketplaceLicensePolicy | null;
}

export class MarketplaceAdmissionPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketplaceAdmissionPolicyError";
  }
}

function repoRoot(): string {
  return process.env.SOLVEX_REPO_ROOT?.trim() || process.cwd();
}

export function loadMarketplaceAdmissionPolicy(
  path = process.env.SOLVEX_MARKETPLACE_ADMISSION_POLICY_PATH?.trim()
    || resolve(repoRoot(), "config/marketplace/admission-policy.json"),
): MarketplaceAdmissionPolicy {
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  if (parsed.schema !== "SOLVEX_MARKETPLACE_ADMISSION_POLICY_V1") {
    throw new MarketplaceAdmissionPolicyError("Admission policy schema is not SOLVEX_MARKETPLACE_ADMISSION_POLICY_V1.");
  }
  if (typeof parsed.pricingPolicyPath !== "string" || !parsed.pricingPolicyPath.trim()) {
    throw new MarketplaceAdmissionPolicyError("Admission policy must name a pricing policy path.");
  }
  let license: MarketplaceLicensePolicy | null = null;
  if (parsed.license !== null && parsed.license !== undefined) {
    if (!parsed.license || typeof parsed.license !== "object" || Array.isArray(parsed.license)) {
      throw new MarketplaceAdmissionPolicyError("License policy must be null or an explicit license object.");
    }
    const value = parsed.license as Record<string, unknown>;
    if (typeof value.classId !== "string" || !value.classId.trim() ||
        typeof value.label !== "string" || !value.label.trim() ||
        typeof value.spdxOrText !== "string" || !value.spdxOrText.trim()) {
      throw new MarketplaceAdmissionPolicyError("Configured license policy is incomplete.");
    }
    license = {
      classId: value.classId.trim(),
      label: value.label.trim(),
      spdxOrText: value.spdxOrText.trim(),
    };
  }
  return {
    schema: "SOLVEX_MARKETPLACE_ADMISSION_POLICY_V1",
    pricingPolicyPath: parsed.pricingPolicyPath.trim(),
    license,
  };
}

export function licensePolicyConfigured(policy = loadMarketplaceAdmissionPolicy()): boolean {
  return policy.license !== null;
}
