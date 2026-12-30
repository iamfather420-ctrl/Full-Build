import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const IRS_FIRST_RATE = 0.21;
export const IRS_FIRST_RESERVE_NAME = "IRS_FIRST_GOVERNMENT_FUNDING_RESERVE";
export const TAX_DESTINATION = "EFTPS";
export const GIFT_DESTINATION = "TREASURY_GIFTS_TO_REDUCE_PUBLIC_DEBT";
export const REMITTANCE_STATUS = "PENDING_OWNER_REMITTANCE";

export interface IrsFirstPolicy {
  schema: "SOLVEX_IRS_FIRST_POLICY_V1";
  version: string;
  reserveName: typeof IRS_FIRST_RESERVE_NAME;
  irsFirstRate: number;
  estimatedTaxRate: number | null;
  estimatedTaxRateStatus: "UNSET" | "CONFIGURED";
  rounding: "HALF_UP_INTEGER_CENTS";
  taxDestination: typeof TAX_DESTINATION;
  giftDestination: typeof GIFT_DESTINATION;
  remittanceStatus: typeof REMITTANCE_STATUS;
  automaticPayments: false;
}

export class IrsFirstPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IrsFirstPolicyError";
  }
}

function repoRoot(): string {
  return process.env.SOLVEX_REPO_ROOT?.trim() || process.cwd();
}

export function parseIrsFirstPolicy(input: unknown): IrsFirstPolicy {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new IrsFirstPolicyError("IRS-First policy must be a JSON object.");
  }
  const value = input as Record<string, unknown>;
  if (value.schema !== "SOLVEX_IRS_FIRST_POLICY_V1") {
    throw new IrsFirstPolicyError("IRS-First policy schema is not SOLVEX_IRS_FIRST_POLICY_V1.");
  }
  if (typeof value.version !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(value.version)) {
    throw new IrsFirstPolicyError("IRS-First policy version is invalid.");
  }
  if (value.reserveName !== IRS_FIRST_RESERVE_NAME) {
    throw new IrsFirstPolicyError("IRS-First reserve must be named IRS_FIRST_GOVERNMENT_FUNDING_RESERVE.");
  }
  if (value.irsFirstRate !== IRS_FIRST_RATE) {
    throw new IrsFirstPolicyError("irsFirstRate must be exactly 0.21.");
  }
  if (value.rounding !== "HALF_UP_INTEGER_CENTS") {
    throw new IrsFirstPolicyError("IRS-First rounding must be HALF_UP_INTEGER_CENTS.");
  }
  if (value.taxDestination !== TAX_DESTINATION) {
    throw new IrsFirstPolicyError("Tax remittance destination must be EFTPS.");
  }
  if (value.giftDestination !== GIFT_DESTINATION) {
    throw new IrsFirstPolicyError("Gift remittance destination must be TREASURY_GIFTS_TO_REDUCE_PUBLIC_DEBT.");
  }
  if (value.automaticPayments !== false) {
    throw new IrsFirstPolicyError("IRS-First policy must keep automatic payments disabled.");
  }

  let estimatedTaxRate: number | null = null;
  let estimatedTaxRateStatus: "UNSET" | "CONFIGURED" = "UNSET";
  if (value.estimatedTaxRate === null || value.estimatedTaxRate === undefined || value.estimatedTaxRate === "UNSET") {
    estimatedTaxRate = null;
    estimatedTaxRateStatus = "UNSET";
  } else if (typeof value.estimatedTaxRate === "number" && Number.isFinite(value.estimatedTaxRate)
      && value.estimatedTaxRate >= 0 && value.estimatedTaxRate <= 1) {
    estimatedTaxRate = value.estimatedTaxRate;
    estimatedTaxRateStatus = "CONFIGURED";
  } else {
    throw new IrsFirstPolicyError("estimatedTaxRate must be UNSET/null or a finite rate between 0 and 1.");
  }
  if (value.estimatedTaxRateStatus !== undefined && value.estimatedTaxRateStatus !== estimatedTaxRateStatus) {
    throw new IrsFirstPolicyError("estimatedTaxRateStatus does not match estimatedTaxRate.");
  }

  return {
    schema: "SOLVEX_IRS_FIRST_POLICY_V1",
    version: value.version,
    reserveName: IRS_FIRST_RESERVE_NAME,
    irsFirstRate: IRS_FIRST_RATE,
    estimatedTaxRate,
    estimatedTaxRateStatus,
    rounding: "HALF_UP_INTEGER_CENTS",
    taxDestination: TAX_DESTINATION,
    giftDestination: GIFT_DESTINATION,
    remittanceStatus: REMITTANCE_STATUS,
    automaticPayments: false,
  };
}

export function loadIrsFirstPolicy(
  path = process.env.SOLVEX_IRS_FIRST_POLICY_PATH?.trim()
    || resolve(repoRoot(), "config/marketplace/irs-first-policy.json"),
): IrsFirstPolicy {
  return parseIrsFirstPolicy(JSON.parse(readFileSync(path, "utf8")));
}

/** Half-up rounding to integer cents. Documented IRS-First rounding rule. */
export function roundHalfUpCents(grossCents: number, rate: number): number {
  if (!Number.isSafeInteger(grossCents) || grossCents < 0) {
    throw new IrsFirstPolicyError("Gross sale amount must be a non-negative integer number of cents.");
  }
  const millionths = Math.round(rate * 1_000_000);
  return Math.floor((grossCents * millionths + 500_000) / 1_000_000);
}

export function allocateIrsFirstSale(grossCents: number, policy: IrsFirstPolicy): {
  reserveCents: number;
  operatingCents: number;
  splitState: "RESERVED_SPLIT_PENDING_TAX_RATE" | "SPLIT_ALLOCATED";
  taxLiabilityCents: number | null;
  publicDebtGiftCents: number | null;
} {
  const reserveCents = roundHalfUpCents(grossCents, policy.irsFirstRate);
  const operatingCents = grossCents - reserveCents;
  if (policy.estimatedTaxRate === null) {
    return {
      reserveCents,
      operatingCents,
      splitState: "RESERVED_SPLIT_PENDING_TAX_RATE",
      taxLiabilityCents: null,
      publicDebtGiftCents: null,
    };
  }
  const uncappedTax = roundHalfUpCents(grossCents, policy.estimatedTaxRate);
  const taxLiabilityCents = Math.min(uncappedTax, reserveCents);
  return {
    reserveCents,
    operatingCents,
    splitState: "SPLIT_ALLOCATED",
    taxLiabilityCents,
    publicDebtGiftCents: reserveCents - taxLiabilityCents,
  };
}
