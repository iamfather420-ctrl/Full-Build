import { chargeForTenant } from "./nonprofit-applications.js";
import { hydrateMarketplaceLifecycleStore } from "./marketplace-lifecycle.js";
import { getLifecycleByProductId } from "./marketplace-lifecycle-store.js";
import { recordMarketplaceSale, type RecordedMarketplaceSale } from "./irs-first-ledger.js";

export async function recordCanonicalMarketplaceSaleEvent(input: {
  saleId: string;
  idempotencyKey: string;
  tenantId: string;
  productId: string;
  occurredAt?: string;
}): Promise<RecordedMarketplaceSale & { listedPriceCents: number; chargeCents: number; paymentsEnabled: false }> {
  await hydrateMarketplaceLifecycleStore(input.tenantId);
  const product = getLifecycleByProductId(input.productId);
  if (!product || product.tenantId !== input.tenantId) {
    throw new Error("MARKETPLACE_PRODUCT_NOT_FOUND");
  }
  if (product.state !== "PUBLISHED" || product.verdict?.verdict !== "VERIFIED") {
    throw new Error("MARKETPLACE_SALE_REQUIRES_PUBLISHED_VERIFIED_PRODUCT");
  }
  if (product.listedPriceCents === null || !product.currency) {
    throw new Error("MARKETPLACE_SALE_PRICE_NOT_DERIVED_FROM_POLICY");
  }
  const charge = chargeForTenant(input.tenantId, product.listedPriceCents);
  const recorded = recordMarketplaceSale({
    saleId: input.saleId,
    idempotencyKey: input.idempotencyKey,
    tenantId: input.tenantId,
    grossCents: charge.chargeCents,
    currency: product.currency,
    occurredAt: input.occurredAt,
    productId: product.productId,
  });
  return {
    ...recorded,
    listedPriceCents: product.listedPriceCents,
    chargeCents: charge.chargeCents,
    paymentsEnabled: false,
  };
}
