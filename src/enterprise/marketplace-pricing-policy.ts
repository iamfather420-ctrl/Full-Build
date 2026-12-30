import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadMarketplaceAdmissionPolicy } from "./marketplace-admission-policy.js";

export type PricingPolicyStatus = "PENDING_OWNER_APPROVAL" | "APPROVED" | "SUPERSEDED";

export interface MarketplacePricingComparable {
  id: string;
  citation: string;
  category: string;
  platform: string;
  priceCents: number;
}

export interface MarketplacePricingPolicy {
  schema: "SOLVEX_MARKETPLACE_PRICING_POLICY_V1";
  version: string;
  status: PricingPolicyStatus;
  currency: string;
  approvedBy: string | null;
  approvedAt: string | null;
  reasoning: Record<string, string>;
  parameters: {
    baseCentsByCategory: Record<string, number>;
    platformAddCents: Record<string, number>;
    sizeFloorBytes: number;
    sizeCentsPerKiB: number;
    sizeAddCapCents: number;
    componentAddCents: number;
    componentAddCapCents: number;
    endpointAddCents: number;
    endpointAddCapCents: number;
    featureAddCents: number;
    featureAddCapCents: number;
    verificationDepthMultipliers: Record<string, number>;
    computePassThrough: boolean;
    supportClassMultipliers: Record<string, number>;
    licensingClassMultipliers: Record<string, number>;
    comparables: MarketplacePricingComparable[];
    minCents: number;
    maxCents: number;
    roundToCents: number;
  };
}

export class MarketplacePricingPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketplacePricingPolicyError";
  }
}

function repoRoot(): string {
  return process.env.SOLVEX_REPO_ROOT?.trim() || process.cwd();
}

function requireInt(value: unknown, name: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) {
    throw new MarketplacePricingPolicyError(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value as number;
}

function requireNumber(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new MarketplacePricingPolicyError(`${name} must be a finite number between ${min} and ${max}.`);
  }
  return value;
}

function requireIntMap(value: unknown, name: string): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MarketplacePricingPolicyError(`${name} must be an object of integer rates.`);
  }
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    out[key] = requireInt(raw, `${name}.${key}`, 0, 1_000_000_000);
  }
  return out;
}

function requireNumberMap(value: unknown, name: string): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MarketplacePricingPolicyError(`${name} must be an object of numeric rates.`);
  }
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    out[key] = requireNumber(raw, `${name}.${key}`, 0, 10);
  }
  return out;
}

export function parseMarketplacePricingPolicy(input: unknown): MarketplacePricingPolicy {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new MarketplacePricingPolicyError("Pricing policy must be a JSON object.");
  }
  const value = input as Record<string, unknown>;
  if (value.schema !== "SOLVEX_MARKETPLACE_PRICING_POLICY_V1") {
    throw new MarketplacePricingPolicyError("Pricing policy schema is not SOLVEX_MARKETPLACE_PRICING_POLICY_V1.");
  }
  if (typeof value.version !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(value.version)) {
    throw new MarketplacePricingPolicyError("Pricing policy version is invalid.");
  }
  if (!["PENDING_OWNER_APPROVAL", "APPROVED", "SUPERSEDED"].includes(String(value.status))) {
    throw new MarketplacePricingPolicyError("Pricing policy status is invalid.");
  }
  if (typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency)) {
    throw new MarketplacePricingPolicyError("Pricing policy currency must be an ISO 4217 code.");
  }
  const parameters = value.parameters;
  if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) {
    throw new MarketplacePricingPolicyError("Pricing policy parameters are required.");
  }
  const p = parameters as Record<string, unknown>;
  const comparables: MarketplacePricingComparable[] = [];
  if (!Array.isArray(p.comparables)) {
    throw new MarketplacePricingPolicyError("comparables must be an array.");
  }
  for (const item of p.comparables) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new MarketplacePricingPolicyError("Each comparable must be an object.");
    }
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.citation !== "string" || !row.citation.trim() ||
        typeof row.category !== "string" || typeof row.platform !== "string") {
      throw new MarketplacePricingPolicyError("Comparables require id, citation, category, and platform.");
    }
    comparables.push({
      id: row.id,
      citation: row.citation.trim(),
      category: row.category,
      platform: row.platform,
      priceCents: requireInt(row.priceCents, "comparable.priceCents", 1, 1_000_000_000),
    });
  }
  const status = value.status as PricingPolicyStatus;
  const approvedBy = value.approvedBy === null || value.approvedBy === undefined ? null : String(value.approvedBy);
  const approvedAt = value.approvedAt === null || value.approvedAt === undefined ? null : String(value.approvedAt);
  if (status === "APPROVED" && (!approvedBy || !approvedAt)) {
    throw new MarketplacePricingPolicyError("An approved pricing policy must record approvedBy and approvedAt.");
  }
  if (status !== "APPROVED" && (approvedBy || approvedAt)) {
    throw new MarketplacePricingPolicyError("Only an approved pricing policy may record approval metadata.");
  }
  return {
    schema: "SOLVEX_MARKETPLACE_PRICING_POLICY_V1",
    version: value.version,
    status,
    currency: value.currency,
    approvedBy,
    approvedAt,
    reasoning: (value.reasoning && typeof value.reasoning === "object" && !Array.isArray(value.reasoning))
      ? value.reasoning as Record<string, string> : {},
    parameters: {
      baseCentsByCategory: requireIntMap(p.baseCentsByCategory, "baseCentsByCategory"),
      platformAddCents: requireIntMap(p.platformAddCents, "platformAddCents"),
      sizeFloorBytes: requireInt(p.sizeFloorBytes, "sizeFloorBytes", 0, 40 * 1024 * 1024),
      sizeCentsPerKiB: requireInt(p.sizeCentsPerKiB, "sizeCentsPerKiB", 0, 10_000),
      sizeAddCapCents: requireInt(p.sizeAddCapCents, "sizeAddCapCents", 0, 1_000_000_000),
      componentAddCents: requireInt(p.componentAddCents, "componentAddCents", 0, 10_000),
      componentAddCapCents: requireInt(p.componentAddCapCents, "componentAddCapCents", 0, 1_000_000_000),
      endpointAddCents: requireInt(p.endpointAddCents, "endpointAddCents", 0, 10_000),
      endpointAddCapCents: requireInt(p.endpointAddCapCents, "endpointAddCapCents", 0, 1_000_000_000),
      featureAddCents: requireInt(p.featureAddCents, "featureAddCents", 0, 10_000),
      featureAddCapCents: requireInt(p.featureAddCapCents, "featureAddCapCents", 0, 1_000_000_000),
      verificationDepthMultipliers: requireNumberMap(p.verificationDepthMultipliers, "verificationDepthMultipliers"),
      computePassThrough: p.computePassThrough === true,
      supportClassMultipliers: requireNumberMap(p.supportClassMultipliers, "supportClassMultipliers"),
      licensingClassMultipliers: requireNumberMap(p.licensingClassMultipliers ?? {}, "licensingClassMultipliers"),
      comparables,
      minCents: requireInt(p.minCents, "minCents", 1, 1_000_000_000),
      maxCents: requireInt(p.maxCents, "maxCents", 1, 1_000_000_000),
      roundToCents: requireInt(p.roundToCents, "roundToCents", 1, 10_000),
    },
  };
}

export function loadMarketplacePricingPolicy(path?: string): MarketplacePricingPolicy {
  const admission = loadMarketplaceAdmissionPolicy();
  const resolved = path
    || process.env.SOLVEX_MARKETPLACE_PRICING_POLICY_PATH?.trim()
    || resolve(repoRoot(), admission.pricingPolicyPath);
  return parseMarketplacePricingPolicy(JSON.parse(readFileSync(resolved, "utf8")));
}

export function pricingPolicyApproved(policy = loadMarketplacePricingPolicy()): boolean {
  return policy.status === "APPROVED";
}
