import assert from "node:assert/strict";
import test from "node:test";
import { marketplacePublicationBlockers, projectPublishedMarketplaceCatalogRow } from "./marketplace-catalog.js";

test("integrity-only candidate cannot be published as a verified product", () => {
  assert.deepEqual(
    marketplacePublicationBlockers({
      status: "DRAFT_PENDING_PRODUCT_VERIFICATION",
      productCorrectnessState: "UNVERIFIED",
      priceCents: 12500,
    }),
    ["CANDIDATE_NOT_DRAFT_READY", "PRODUCT_CORRECTNESS_VERIFICATION_REQUIRED"],
  );
});

test("candidate without server-approved price cannot be published", () => {
  assert.deepEqual(
    marketplacePublicationBlockers({
      status: "DRAFT_READY",
      productCorrectnessState: "VERIFIED",
      priceCents: null,
    }),
    ["APPROVED_PRICE_REQUIRED"],
  );
});

test("publication requires draft state, independent product correctness, and positive integer price", () => {
  assert.deepEqual(
    marketplacePublicationBlockers({
      status: "DRAFT_READY",
      productCorrectnessState: "VERIFIED",
      priceCents: 12500,
    }),
    [],
  );
});

test("published or withdrawn candidates cannot be republished by the draft approval path", () => {
  assert.deepEqual(
    marketplacePublicationBlockers({
      status: "PUBLISHED",
      productCorrectnessState: "VERIFIED",
      priceCents: 12500,
    }),
    ["CANDIDATE_NOT_DRAFT_READY"],
  );
});

test("catalog row projection emits publishedAt + solutionJobId from DB columns", () => {
  const jobId = "123e4567-e89b-42d3-a456-426614174000";
  const fromDate = projectPublishedMarketplaceCatalogRow({
    id: "prod-1", slug: "solvex-prod-1", name: "Helper", category: "Software",
    short_description: "short", description: "long", price_cents: "12500",
    currency: "USD", artifact_sha256: "a".repeat(64),
    evidence_bundle_sha256: "b".repeat(64),
    published_at: new Date("2027-01-01T12:00:00.000Z"), solution_job_id: jobId,
  });
  assert.equal(fromDate.publishedAt, "2027-01-01T12:00:00.000Z");
  assert.equal(fromDate.solutionJobId, jobId);
  assert.equal(fromDate.priceCents, 12500);
  const fromString = projectPublishedMarketplaceCatalogRow({
    published_at: "2027-01-02T00:00:00.000Z", solution_job_id: jobId,
  });
  assert.equal(fromString.publishedAt, "2027-01-02T00:00:00.000Z");
  assert.equal(fromString.solutionJobId, jobId);
  // Missing/invalid column values emit null, never a fabricated date or id.
  const missing = projectPublishedMarketplaceCatalogRow({
    published_at: null, solution_job_id: null,
  });
  assert.equal(missing.publishedAt, null);
  assert.equal(missing.solutionJobId, null);
  const invalid = projectPublishedMarketplaceCatalogRow({
    published_at: "not-a-date", solution_job_id: "",
  });
  assert.equal(invalid.publishedAt, null);
  assert.equal(invalid.solutionJobId, null);
});
