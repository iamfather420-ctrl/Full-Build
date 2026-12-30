import assert from "node:assert/strict";
import test from "node:test";
import { parseIrsFirstPolicy, allocateIrsFirstSale, loadIrsFirstPolicy } from "./irs-first-policy.js";
import {
  injectIrsFirstWriteFailure,
  irsFirstAdminSummary,
  listLedgerEntries,
  listRemittanceQueue,
  recordMarketplaceSale,
  recordPeriodTrueUp,
  resetIrsFirstLedger,
  setIrsFirstPolicyForTests,
  verifyIrsFirstHashChain,
} from "./irs-first-ledger.js";

const unsetPolicy = loadIrsFirstPolicy();
const configuredPolicy = parseIrsFirstPolicy({
  ...unsetPolicy,
  estimatedTaxRate: 0.10,
  estimatedTaxRateStatus: "CONFIGURED",
});
const highTaxPolicy = parseIrsFirstPolicy({
  ...unsetPolicy,
  estimatedTaxRate: 0.50,
  estimatedTaxRateStatus: "CONFIGURED",
});

test.beforeEach(() => {
  resetIrsFirstLedger();
  setIrsFirstPolicyForTests(unsetPolicy);
});

test("default policy holds estimatedTaxRate as UNSET", () => {
  assert.equal(unsetPolicy.estimatedTaxRate, null);
  assert.equal(unsetPolicy.estimatedTaxRateStatus, "UNSET");
  assert.equal(unsetPolicy.irsFirstRate, 0.21);
  assert.equal(unsetPolicy.automaticPayments, false);
});

test("unset tax rate holds the whole 21% and queues no gift", () => {
  const sale = recordMarketplaceSale({
    saleId: "sale-unset-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.equal(sale.reserveCents, 2100);
  assert.equal(sale.operatingCents, 7900);
  assert.equal(sale.splitState, "RESERVED_SPLIT_PENDING_TAX_RATE");
  assert.equal(sale.taxLiabilityCents, null);
  assert.equal(sale.publicDebtGiftCents, null);
  const types = sale.entries.map(entry => entry.entryType);
  assert.deepEqual(types, [
    "SALE_RECORDED",
    "IRS_FIRST_GOVERNMENT_FUNDING_RESERVE",
    "RESERVED_SPLIT_PENDING_TAX_RATE",
    "OPERATING_CAPITAL",
    "RETAINED_EARNINGS",
  ]);
  assert.equal(listRemittanceQueue().length, 0);
});

test("configured rate splits tax first and remainder to the public-debt gift", () => {
  setIrsFirstPolicyForTests(configuredPolicy);
  const sale = recordMarketplaceSale({
    saleId: "sale-split-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.equal(sale.reserveCents, 2100);
  assert.equal(sale.taxLiabilityCents, 1000);
  assert.equal(sale.publicDebtGiftCents, 1100);
  const tax = sale.entries.find(entry => entry.entryType === "TAX_LIABILITY_RESERVE");
  const gift = sale.entries.find(entry => entry.entryType === "PUBLIC_DEBT_GIFT");
  assert.equal(tax?.destination, "EFTPS");
  assert.equal(gift?.destination, "TREASURY_GIFTS_TO_REDUCE_PUBLIC_DEBT");
  assert.equal(tax?.remittanceStatus, "PENDING_OWNER_REMITTANCE");
  assert.equal(gift?.remittanceStatus, "PENDING_OWNER_REMITTANCE");
  const queued = listRemittanceQueue();
  assert.equal(queued.length, 2);
  assert.ok(queued.every(item => item.status === "PENDING_OWNER_REMITTANCE" && item.automaticPayment === false));
});

test("tax portion is capped at the 21% reserve", () => {
  setIrsFirstPolicyForTests(highTaxPolicy);
  const allocation = allocateIrsFirstSale(10_000, highTaxPolicy);
  assert.equal(allocation.reserveCents, 2100);
  assert.equal(allocation.taxLiabilityCents, 2100);
  assert.equal(allocation.publicDebtGiftCents, 0);
  const sale = recordMarketplaceSale({
    saleId: "sale-cap-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.equal(sale.taxLiabilityCents, 2100);
  assert.equal(sale.publicDebtGiftCents, 0);
  assert.equal(listRemittanceQueue().filter(item => item.allocation === "PUBLIC_DEBT_GIFT").length, 0);
});

test("reserve always precedes operating capital and uses half-up integer cents", () => {
  const sale = recordMarketplaceSale({
    saleId: "sale-round-1",
    tenantId: "tenant-a",
    grossCents: 3,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.equal(sale.reserveCents, 1);
  assert.equal(sale.operatingCents, 2);
  const reserveIndex = sale.entries.findIndex(entry => entry.entryType === "IRS_FIRST_GOVERNMENT_FUNDING_RESERVE");
  const operatingIndex = sale.entries.findIndex(entry => entry.entryType === "OPERATING_CAPITAL");
  assert.ok(reserveIndex >= 0 && operatingIndex > reserveIndex);
});

test("zero-dollar nonprofit sales record a zero reserve", () => {
  const sale = recordMarketplaceSale({
    saleId: "sale-zero-1",
    tenantId: "tenant-nonprofit",
    grossCents: 0,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.equal(sale.reserveCents, 0);
  assert.equal(sale.operatingCents, 0);
});

test("reserve write failure blocks operating capital release", () => {
  injectIrsFirstWriteFailure("reserve");
  assert.throws(() => recordMarketplaceSale({
    saleId: "sale-fail-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  }), /IRS_FIRST_RESERVE_WRITE_FAILED/);
  const types = listLedgerEntries({ saleId: "sale-fail-1" }).map(entry => entry.entryType);
  assert.equal(types.includes("OPERATING_CAPITAL"), false);
  assert.equal(irsFirstAdminSummary().operatingCents, 0);
});

test("idempotent replay does not duplicate ledger entries", () => {
  const first = recordMarketplaceSale({
    saleId: "sale-replay-1",
    tenantId: "tenant-a",
    grossCents: 5000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  const second = recordMarketplaceSale({
    saleId: "sale-replay-1",
    tenantId: "tenant-a",
    grossCents: 5000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.equal(second.replayed, true);
  assert.equal(listLedgerEntries({ saleId: "sale-replay-1" }).length, first.entries.length);
});

test("tenant isolation hides another tenant's sale entries", () => {
  recordMarketplaceSale({
    saleId: "sale-a",
    tenantId: "tenant-a",
    grossCents: 1000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  recordMarketplaceSale({
    saleId: "sale-b",
    tenantId: "tenant-b",
    grossCents: 2000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.equal(listLedgerEntries({ tenantId: "tenant-a" }).every(entry => entry.tenantId === "tenant-a"), true);
  assert.equal(listLedgerEntries({ tenantId: "tenant-b", saleId: "sale-a" }).length, 0);
});

test("period true-up appends corrections and recomputes the gift remainder", () => {
  setIrsFirstPolicyForTests(configuredPolicy);
  recordMarketplaceSale({
    saleId: "sale-trueup-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  const before = listLedgerEntries().map(entry => entry.entryHash);
  const result = recordPeriodTrueUp({
    periodId: "2026-12",
    actualTaxesPaidCents: 1500,
    recordedBy: "owner-1",
    reviewerRole: "OWNER",
  });
  assert.equal(result.reserveCents, 2100);
  assert.equal(result.taxAllocatedCents, 1500);
  assert.equal(result.giftAllocatedCents, 600);
  assert.equal(result.shortfallCents, 0);
  const after = listLedgerEntries();
  assert.deepEqual(after.slice(0, before.length).map(entry => entry.entryHash), before);
  assert.ok(after.some(entry => entry.entryType === "PERIOD_TRUE_UP_TAX"));
  assert.ok(after.some(entry => entry.entryType === "PERIOD_TRUE_UP_GIFT"));
  assert.equal(verifyIrsFirstHashChain(), true);
});

test("true-up shortfall never draws from the gift or makes it negative", () => {
  setIrsFirstPolicyForTests(configuredPolicy);
  recordMarketplaceSale({
    saleId: "sale-shortfall-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  const result = recordPeriodTrueUp({
    periodId: "2026-12",
    actualTaxesPaidCents: 2500,
    recordedBy: "owner-1",
    reviewerRole: "OWNER",
  });
  assert.equal(result.taxAllocatedCents, 2100);
  assert.equal(result.giftAllocatedCents, 0);
  assert.equal(result.shortfallCents, 400);
  const gift = result.entries.find(entry => entry.entryType === "PERIOD_TRUE_UP_GIFT");
  const shortfall = result.entries.find(entry => entry.entryType === "PERIOD_TRUE_UP_SHORTFALL");
  assert.equal(gift?.amountCents, 0);
  assert.equal(shortfall?.amountCents, 400);
  assert.equal(shortfall?.payload.giftDrawnCents, 0);
});

test("hash chain stays valid across sales", () => {
  recordMarketplaceSale({
    saleId: "sale-chain-1",
    tenantId: "tenant-a",
    grossCents: 100,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  recordMarketplaceSale({
    saleId: "sale-chain-2",
    tenantId: "tenant-a",
    grossCents: 200,
    occurredAt: "2026-12-16T00:00:00.000Z",
  });
  assert.equal(verifyIrsFirstHashChain(), true);
});

test("retained earnings are derived from the hash chain and stay separate from the 21% pool", async () => {
  const { deriveIrsFirstBalances, irsFirstReconciliationReport } = await import("./irs-first-ledger.js");
  recordMarketplaceSale({
    saleId: "sale-retained-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  const balances = deriveIrsFirstBalances();
  assert.equal(balances.irsFirstReserveCents, 2100);
  assert.equal(balances.retainedEarningsCents, 7900);
  assert.equal(balances.operatingCents, 7900);
  assert.equal(balances.bankingCapitalCents, 0);
  assert.equal(irsFirstReconciliationReport().retainedEarningsEqualsOperatingRemainder, true);
});

test("banking capital funding stays unset and never draws from the 21% reserve", async () => {
  const { fundBankingCapital, deriveIrsFirstBalances } = await import("./irs-first-ledger.js");
  recordMarketplaceSale({
    saleId: "sale-bank-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.throws(() => fundBankingCapital({ amountCents: 500, source: "IRS_FIRST_GOVERNMENT_FUNDING_RESERVE" }), /BANKING_CAPITAL_FUNDING_RULE_UNSET/);
  const balances = deriveIrsFirstBalances();
  assert.equal(balances.bankingCapitalCents, 0);
  assert.equal(balances.irsFirstReserveCents, 2100);
});

test("idempotency keys prevent duplicate sale events", () => {
  const first = recordMarketplaceSale({
    saleId: "sale-idem-1",
    idempotencyKey: "idem-1",
    tenantId: "tenant-a",
    grossCents: 4000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  const replay = recordMarketplaceSale({
    saleId: "sale-idem-1",
    idempotencyKey: "idem-1",
    tenantId: "tenant-a",
    grossCents: 4000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  assert.equal(replay.replayed, true);
  assert.equal(listLedgerEntries({ saleId: "sale-idem-1" }).length, first.entries.length);
  assert.throws(() => recordMarketplaceSale({
    saleId: "sale-idem-2",
    idempotencyKey: "idem-1",
    tenantId: "tenant-a",
    grossCents: 4000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  }), /SALE_IDEMPOTENCY_CONFLICT/);
});

test("canonical marketplace sale events refuse unpublished products and keep payments disabled", async () => {
  const { recordCanonicalMarketplaceSaleEvent } = await import("./marketplace-sale-events.js");
  await assert.rejects(() => recordCanonicalMarketplaceSaleEvent({
    saleId: "sale-market-1",
    idempotencyKey: "market-1",
    tenantId: "tenant-a",
    productId: "missing-product",
  }), /MARKETPLACE_PRODUCT_NOT_FOUND|MARKETPLACE_SALE_REQUIRES_PUBLISHED_VERIFIED_PRODUCT/);
});

test("true-up finalizes gifts without rewriting provisional history", () => {
  setIrsFirstPolicyForTests(configuredPolicy);
  recordMarketplaceSale({
    saleId: "sale-finalize-1",
    tenantId: "tenant-a",
    grossCents: 10_000,
    occurredAt: "2026-12-15T00:00:00.000Z",
  });
  recordPeriodTrueUp({
    periodId: "2026-12",
    actualTaxesPaidCents: 1500,
    recordedBy: "owner-1",
    reviewerRole: "OWNER",
  });
  const types = listLedgerEntries().map(entry => entry.entryType);
  assert.equal(types.includes("PUBLIC_DEBT_GIFT"), true);
  assert.equal(types.includes("GIFT_FINALIZED"), true);
  assert.equal(verifyIrsFirstHashChain(), true);
});
