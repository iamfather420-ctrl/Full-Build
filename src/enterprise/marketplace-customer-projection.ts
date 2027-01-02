import { productPageUrl, verificationPageUrl } from "./marketplace-customer-surface.js";
import type { MarketplaceLifecycleRecord } from "./marketplace-lifecycle-store.js";
import { chargeForTenant } from "./nonprofit-applications.js";

/** Real recorded publication time only; never derived from updatedAt. */
function publishedAtOf(record: MarketplaceLifecycleRecord): string | null {
  if (record.state !== "PUBLISHED") return null;
  const value = record.publishedAt;
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

export function projectPublicMarketplaceProduct(record: MarketplaceLifecycleRecord) {
  return {
    id: record.productId,
    slug: record.slug,
    // marketplace_canonical_products.job_id: the solution job this product
    // was generated from. publishedAt is the timestamp recorded at the
    // PUBLISHED transition (record_json); legacy records without one emit
    // null rather than a fabricated date.
    solutionJobId: record.jobId,
    publishedAt: publishedAtOf(record),
    name: record.artifact.displayName,
    description: record.artifact.description,
    category: record.artifact.category,
    platform: record.artifact.platform,
    priceCents: record.listedPriceCents,
    currency: record.currency,
    artifactSha256: record.artifact.artifactSha256,
    evidenceSha256: record.verdict?.evidenceSha256 ?? null,
    verified: record.verdict?.verdict === "VERIFIED",
    availability: record.state === "PUBLISHED" ? "available" : "unavailable",
    productPageUrl: productPageUrl(record.slug),
    verificationPageUrl: verificationPageUrl(record.jobId),
    executionAuthorized: false,
  };
}

export function projectTerminalVerification(record: MarketplaceLifecycleRecord) {
  return {
    jobId: record.jobId,
    productId: record.productId,
    state: record.state,
    artifactSha256: record.artifact.artifactSha256,
    sourceSha256: record.artifact.sourceSha256,
    version: record.artifact.version,
    sizeBytes: record.artifact.sizeBytes,
    provenance: {
      createdAt: record.artifact.provenance.createdAt,
      sourceDigest: record.artifact.provenance.sourceDigest,
    },
    execution: record.execution ? {
      executed: record.execution.executed,
      runtime: record.execution.runtime,
      durationMs: record.execution.durationMs,
      result: record.execution.result,
      error: record.execution.error,
    } : null,
    checks: record.checks?.checks ?? [],
    verdict: record.verdict ? {
      verdict: record.verdict.verdict,
      evidenceSha256: record.verdict.evidenceSha256,
      reason: record.verdict.reason,
    } : null,
    price: record.price ? {
      priceCents: record.price.priceCents,
      currency: record.price.currency,
      policyVersion: record.price.policyVersion,
      policyStatus: record.price.policyStatus,
      factors: record.price.factors,
      rationaleSha256: record.price.rationaleSha256,
    } : null,
    publicationBlockedReasons: record.publicationBlockedReasons,
    charge: record.listedPriceCents === null ? null : chargeForTenant(record.tenantId, record.listedPriceCents),
    productPageUrl: productPageUrl(record.slug),
    verificationPageUrl: verificationPageUrl(record.jobId),
    executionAuthorized: false,
  };
}
