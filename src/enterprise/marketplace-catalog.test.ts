import assert from "node:assert/strict";
import test from "node:test";
import { marketplacePublicationBlockers } from "./marketplace-catalog.js";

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
