import { digestCanonical } from "./marketplace-canonical.js";
import type { MarketplacePricingPolicy } from "./marketplace-pricing-policy.js";

export type VerificationDepth =
  | "INTEGRITY_ONLY"
  | "PRODUCT_EXECUTED"
  | "PRODUCT_EXECUTED_AND_SECURITY"
  | "PRODUCT_FULL";

export interface MarketplacePricingInputs {
  category: string;
  platform: string;
  sizeBytes: number;
  componentCount: number;
  endpointCount: number;
  featureCount: number;
  verificationDepth: VerificationDepth;
  recordedComputeCostCents: number | null;
  supportClass: string;
  licensingClass: string | null;
}

export interface MarketplacePriceFactor {
  name: string;
  input: unknown;
  rate: unknown;
  amountCents: number;
  explanation: string;
}

export interface MarketplaceComputedPrice {
  priceCents: number;
  currency: string;
  policyVersion: string;
  policyStatus: MarketplacePricingPolicy["status"];
  inputs: MarketplacePricingInputs;
  factors: MarketplacePriceFactor[];
  rationaleSha256: string;
  publishable: boolean;
  blockedReason: string | null;
}

export class MarketplacePricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MarketplacePricingError";
  }
}

function lookup(map: Record<string, number>, key: string, fallbackKey = "default"): number {
  if (Object.prototype.hasOwnProperty.call(map, key)) return map[key];
  if (Object.prototype.hasOwnProperty.call(map, fallbackKey)) return map[fallbackKey];
  throw new MarketplacePricingError(`Pricing policy has no rate for '${key}' and no default.`);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

export function measurePricingInputs(input: {
  category?: string;
  platform?: string;
  bytes: Uint8Array;
  text?: string;
  verificationDepth: VerificationDepth;
  recordedComputeCostCents?: number | null;
  supportClass?: string;
  licensingClass?: string | null;
}): MarketplacePricingInputs {
  const text = input.text ?? Buffer.from(input.bytes).toString("utf8");
  const componentMatches = text.match(/\b(function|class|export|def |fn )\b/g) ?? [];
  const endpointMatches = text.match(/\b(app\.(get|post|put|patch|delete)|router\.(get|post)|fetch\(|\/api\/)/gi) ?? [];
  const featureMatches = text.match(/\b(return|export default|async function)\b/g) ?? [];
  return {
    category: input.category?.trim() || "jit_function",
    platform: input.platform?.trim() || "server",
    sizeBytes: input.bytes.byteLength,
    componentCount: Math.max(1, componentMatches.length),
    endpointCount: endpointMatches.length,
    featureCount: Math.max(1, featureMatches.length),
    verificationDepth: input.verificationDepth,
    recordedComputeCostCents: input.recordedComputeCostCents ?? null,
    supportClass: input.supportClass?.trim() || "standard",
    licensingClass: input.licensingClass ?? null,
  };
}

export function computeMarketplacePrice(
  policy: MarketplacePricingPolicy,
  inputs: MarketplacePricingInputs,
): MarketplaceComputedPrice {
  if (!Number.isSafeInteger(inputs.sizeBytes) || inputs.sizeBytes < 1) {
    throw new MarketplacePricingError("Measured artifact size is required.");
  }
  if (!Number.isSafeInteger(inputs.componentCount) || inputs.componentCount < 1) {
    throw new MarketplacePricingError("Measured component count is required.");
  }
  if (!Number.isSafeInteger(inputs.endpointCount) || inputs.endpointCount < 0) {
    throw new MarketplacePricingError("Measured endpoint count is required.");
  }
  if (!Number.isSafeInteger(inputs.featureCount) || inputs.featureCount < 1) {
    throw new MarketplacePricingError("Measured feature count is required.");
  }

  const p = policy.parameters;
  const factors: MarketplacePriceFactor[] = [];
  const base = lookup(p.baseCentsByCategory, inputs.category);
  factors.push({
    name: "category_base",
    input: inputs.category,
    rate: base,
    amountCents: base,
    explanation: `Category base for ${inputs.category} from policy ${policy.version}.`,
  });

  const platformAdd = lookup(p.platformAddCents, inputs.platform);
  factors.push({
    name: "platform_add",
    input: inputs.platform,
    rate: platformAdd,
    amountCents: platformAdd,
    explanation: `Platform adder for ${inputs.platform}.`,
  });

  const billableBytes = Math.max(0, inputs.sizeBytes - p.sizeFloorBytes);
  const sizeAdd = Math.min(p.sizeAddCapCents, Math.ceil(billableBytes / 1024) * p.sizeCentsPerKiB);
  factors.push({
    name: "measured_size",
    input: { sizeBytes: inputs.sizeBytes, floorBytes: p.sizeFloorBytes },
    rate: { centsPerKiB: p.sizeCentsPerKiB, capCents: p.sizeAddCapCents },
    amountCents: sizeAdd,
    explanation: "Size adder uses measured artifact bytes above the configured floor.",
  });

  const componentAdd = Math.min(p.componentAddCapCents, Math.max(0, inputs.componentCount - 1) * p.componentAddCents);
  factors.push({
    name: "measured_components",
    input: inputs.componentCount,
    rate: { centsEach: p.componentAddCents, capCents: p.componentAddCapCents },
    amountCents: componentAdd,
    explanation: "Component adder uses the measured file/module count after the first component.",
  });

  const endpointAdd = Math.min(p.endpointAddCapCents, inputs.endpointCount * p.endpointAddCents);
  factors.push({
    name: "measured_endpoints",
    input: inputs.endpointCount,
    rate: { centsEach: p.endpointAddCents, capCents: p.endpointAddCapCents },
    amountCents: endpointAdd,
    explanation: "Endpoint adder uses measured HTTP/RPC surfaces. Zero when none are present.",
  });

  const featureAdd = Math.min(p.featureAddCapCents, Math.max(0, inputs.featureCount - 1) * p.featureAddCents);
  factors.push({
    name: "measured_features",
    input: inputs.featureCount,
    rate: { centsEach: p.featureAddCents, capCents: p.featureAddCapCents },
    amountCents: featureAdd,
    explanation: "Feature adder uses measured distinct capabilities after the first.",
  });

  const computeAdd = p.computePassThrough && inputs.recordedComputeCostCents !== null
    ? inputs.recordedComputeCostCents : 0;
  if (inputs.recordedComputeCostCents !== null &&
      (!Number.isSafeInteger(inputs.recordedComputeCostCents) || inputs.recordedComputeCostCents < 0)) {
    throw new MarketplacePricingError("Recorded compute cost must be a non-negative integer when present.");
  }
  factors.push({
    name: "recorded_compute_cost",
    input: inputs.recordedComputeCostCents,
    rate: { passThrough: p.computePassThrough },
    amountCents: computeAdd,
    explanation: inputs.recordedComputeCostCents === null
      ? "No compute cost was recorded on the job; no compute amount was invented."
      : "Compute cost is the amount actually recorded on the job.",
  });

  const subtotal = base + platformAdd + sizeAdd + componentAdd + endpointAdd + featureAdd + computeAdd;
  const depth = lookup(p.verificationDepthMultipliers, inputs.verificationDepth, "");
  factors.push({
    name: "verification_depth",
    input: inputs.verificationDepth,
    rate: depth,
    amountCents: Math.round(subtotal * depth) - subtotal,
    explanation: `Verification depth multiplier ${depth} for ${inputs.verificationDepth}.`,
  });

  const support = lookup(p.supportClassMultipliers, inputs.supportClass);
  const afterDepth = Math.round(subtotal * depth);
  factors.push({
    name: "support_class",
    input: inputs.supportClass,
    rate: support,
    amountCents: Math.round(afterDepth * support) - afterDepth,
    explanation: `Support class multiplier ${support} for ${inputs.supportClass}.`,
  });

  let afterSupport = Math.round(afterDepth * support);
  if (inputs.licensingClass) {
    if (!Object.prototype.hasOwnProperty.call(p.licensingClassMultipliers, inputs.licensingClass)) {
      throw new MarketplacePricingError(`Licensing class '${inputs.licensingClass}' is not in the pricing policy.`);
    }
    const licenseMul = p.licensingClassMultipliers[inputs.licensingClass];
    factors.push({
      name: "licensing_class",
      input: inputs.licensingClass,
      rate: licenseMul,
      amountCents: Math.round(afterSupport * licenseMul) - afterSupport,
      explanation: `Licensing class multiplier ${licenseMul} for configured class ${inputs.licensingClass}.`,
    });
    afterSupport = Math.round(afterSupport * licenseMul);
  } else {
    factors.push({
      name: "licensing_class",
      input: null,
      rate: null,
      amountCents: 0,
      explanation: "No license class is configured. Price can be computed for review; publication stays blocked.",
    });
  }

  const matchingComparables = p.comparables.filter(row =>
    row.category === inputs.category && row.platform === inputs.platform);
  if (matchingComparables.length > 0) {
    const cited = matchingComparables[0];
    factors.push({
      name: "cited_comparable",
      input: cited,
      rate: cited.priceCents,
      amountCents: 0,
      explanation: `Comparable ${cited.id} is cited as ${cited.citation}. It is recorded for explanation and does not silently replace the computed price.`,
    });
  } else {
    factors.push({
      name: "cited_comparable",
      input: null,
      rate: null,
      amountCents: 0,
      explanation: "No owner-cited comparable applies to this category and platform.",
    });
  }

  const bounded = clamp(roundTo(afterSupport, p.roundToCents), p.minCents, p.maxCents);
  factors.push({
    name: "bounds_and_rounding",
    input: { rawCents: afterSupport, minCents: p.minCents, maxCents: p.maxCents, roundToCents: p.roundToCents },
    rate: p.roundToCents,
    amountCents: bounded - afterSupport,
    explanation: "Final listed price is rounded and bounded by the policy.",
  });

  const blockedReason = inputs.verificationDepth === "INTEGRITY_ONLY"
    ? "INTEGRITY_ONLY_CANNOT_PRICE_FOR_PUBLICATION"
    : policy.status !== "APPROVED"
      ? "PRICING_POLICY_PENDING_OWNER_APPROVAL"
      : null;

  const result: MarketplaceComputedPrice = {
    priceCents: bounded,
    currency: policy.currency,
    policyVersion: policy.version,
    policyStatus: policy.status,
    inputs,
    factors,
    rationaleSha256: "",
    publishable: blockedReason === null && bounded > 0,
    blockedReason,
  };
  result.rationaleSha256 = digestCanonical({
    policyVersion: result.policyVersion,
    priceCents: result.priceCents,
    currency: result.currency,
    inputs: result.inputs,
    factors: result.factors,
  });
  return result;
}

export function applyNonprofitChargeWaiver(input: {
  listedPriceCents: number;
  entitlementId: string | null;
}): { chargeCents: number; listedPriceCents: number; rationale: string | null } {
  if (!input.entitlementId) {
    return { chargeCents: input.listedPriceCents, listedPriceCents: input.listedPriceCents, rationale: null };
  }
  return {
    chargeCents: 0,
    listedPriceCents: input.listedPriceCents,
    rationale: `approved nonprofit entitlement ${input.entitlementId}`,
  };
}
