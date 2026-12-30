import { randomUUID } from "node:crypto";
import { digestCanonical, sha256Hex } from "./marketplace-canonical.js";
import {
  allocateIrsFirstSale,
  GIFT_DESTINATION,
  IRS_FIRST_RESERVE_NAME,
  loadIrsFirstPolicy,
  REMITTANCE_STATUS,
  TAX_DESTINATION,
  type IrsFirstPolicy,
} from "./irs-first-policy.js";

export const GENESIS_HASH = "0".repeat(64);

export type IrsFirstEntryType =
  | "SALE_RECORDED"
  | "IRS_FIRST_GOVERNMENT_FUNDING_RESERVE"
  | "RESERVED_SPLIT_PENDING_TAX_RATE"
  | "TAX_LIABILITY_RESERVE"
  | "PUBLIC_DEBT_GIFT"
  | "OPERATING_CAPITAL"
  | "RETAINED_EARNINGS"
  | "PERIOD_TRUE_UP_TAX"
  | "PERIOD_TRUE_UP_GIFT"
  | "PERIOD_TRUE_UP_SHORTFALL"
  | "GIFT_FINALIZED"
  | "SALE_BLOCKED"
  | "BANKING_CAPITAL_BLOCKED";

export interface IrsFirstLedgerEntry {
  sequence: number;
  entryId: string;
  tenantId: string;
  saleId: string | null;
  periodId: string | null;
  entryType: IrsFirstEntryType;
  amountCents: number;
  currency: string;
  destination: string | null;
  remittanceStatus: typeof REMITTANCE_STATUS | null;
  payload: Record<string, unknown>;
  previousHash: string;
  entryHash: string;
  recordedAt: string;
}

export interface IrsFirstRemittanceItem {
  id: string;
  tenantId: string;
  saleId: string | null;
  periodId: string | null;
  allocation: "TAX_LIABILITY_RESERVE" | "PUBLIC_DEBT_GIFT";
  amountCents: number;
  destination: typeof TAX_DESTINATION | typeof GIFT_DESTINATION;
  status: typeof REMITTANCE_STATUS;
  automaticPayment: false;
}

export interface RecordMarketplaceSaleInput {
  saleId: string;
  tenantId: string;
  grossCents: number;
  currency?: string;
  occurredAt?: string;
  productId?: string | null;
  idempotencyKey?: string;
}

export interface RecordedMarketplaceSale {
  saleId: string;
  tenantId: string;
  grossCents: number;
  reserveCents: number;
  operatingCents: number;
  splitState: "RESERVED_SPLIT_PENDING_TAX_RATE" | "SPLIT_ALLOCATED";
  taxLiabilityCents: number | null;
  publicDebtGiftCents: number | null;
  operatingReleased: boolean;
  replayed: boolean;
  entries: IrsFirstLedgerEntry[];
}

export interface PeriodTrueUpResult {
  periodId: string;
  reserveCents: number;
  actualTaxesPaidCents: number;
  taxAllocatedCents: number;
  giftAllocatedCents: number;
  shortfallCents: number;
  entries: IrsFirstLedgerEntry[];
}

const SALE_ID = /^[A-Za-z0-9._:-]{1,120}$/;
const TENANT_ID = /^[A-Za-z0-9._:-]{1,120}$/;
const PERIOD_ID = /^[0-9]{4}-(0[1-9]|1[0-2]|Q[1-4])$/;

let policyOverride: IrsFirstPolicy | null = null;
let failNextReserveWrite = false;
let failNextOperatingWrite = false;

const entries: IrsFirstLedgerEntry[] = [];
const remittances: IrsFirstRemittanceItem[] = [];
const sales = new Map<string, RecordedMarketplaceSale>();
const idempotency = new Map<string, { saleId: string; grossCents: number }>();
const trueUps = new Map<string, PeriodTrueUpResult>();
const bankingCapitalEntries: IrsFirstLedgerEntry[] = [];

export function resetIrsFirstLedger(): void {
  entries.length = 0;
  remittances.length = 0;
  sales.clear();
  idempotency.clear();
  bankingCapitalEntries.length = 0;
  trueUps.clear();
  policyOverride = null;
  failNextReserveWrite = false;
  failNextOperatingWrite = false;
}

export function setIrsFirstPolicyForTests(policy: IrsFirstPolicy | null): void {
  policyOverride = policy;
}

export function injectIrsFirstWriteFailure(kind: "reserve" | "operating"): void {
  if (kind === "reserve") failNextReserveWrite = true;
  else failNextOperatingWrite = true;
}

function currentPolicy(): IrsFirstPolicy {
  return policyOverride ?? loadIrsFirstPolicy();
}

function periodIdFrom(occurredAt: string): string {
  const date = new Date(occurredAt);
  if (Number.isNaN(date.getTime())) throw new Error("INVALID_SALE_TIMESTAMP");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}`;
}

function saleKey(tenantId: string, saleId: string): string {
  return `${tenantId}:${saleId}`;
}

function lastHash(): string {
  return entries.length === 0 ? GENESIS_HASH : entries[entries.length - 1]!.entryHash;
}

function appendEntry(input: Omit<IrsFirstLedgerEntry, "sequence" | "entryId" | "previousHash" | "entryHash" | "recordedAt">): IrsFirstLedgerEntry {
  const previousHash = lastHash();
  const recordedAt = new Date().toISOString();
  const unsigned = {
    tenantId: input.tenantId,
    saleId: input.saleId,
    periodId: input.periodId,
    entryType: input.entryType,
    amountCents: input.amountCents,
    currency: input.currency,
    destination: input.destination,
    remittanceStatus: input.remittanceStatus,
    payload: input.payload,
    previousHash,
    recordedAt,
  };
  const entry: IrsFirstLedgerEntry = {
    sequence: entries.length + 1,
    entryId: randomUUID(),
    ...unsigned,
    entryHash: sha256Hex(`${previousHash}\n${digestCanonical(unsigned)}`),
  };
  entries.push(entry);
  return entry;
}

function queueRemittance(item: Omit<IrsFirstRemittanceItem, "id" | "status" | "automaticPayment">): void {
  if (item.amountCents <= 0) return;
  remittances.push({
    id: randomUUID(),
    ...item,
    status: REMITTANCE_STATUS,
    automaticPayment: false,
  });
}

export function verifyIrsFirstHashChain(chain: IrsFirstLedgerEntry[] = entries): boolean {
  let previous = GENESIS_HASH;
  for (const entry of chain) {
    if (entry.previousHash !== previous) return false;
    const unsigned = {
      tenantId: entry.tenantId,
      saleId: entry.saleId,
      periodId: entry.periodId,
      entryType: entry.entryType,
      amountCents: entry.amountCents,
      currency: entry.currency,
      destination: entry.destination,
      remittanceStatus: entry.remittanceStatus,
      payload: entry.payload,
      previousHash: entry.previousHash,
      recordedAt: entry.recordedAt,
    };
    if (entry.entryHash !== sha256Hex(`${entry.previousHash}\n${digestCanonical(unsigned)}`)) return false;
    previous = entry.entryHash;
  }
  return true;
}

export function recordMarketplaceSale(input: RecordMarketplaceSaleInput): RecordedMarketplaceSale {
  if (!SALE_ID.test(input.saleId)) throw new Error("INVALID_SALE_ID");
  if (!TENANT_ID.test(input.tenantId)) throw new Error("INVALID_TENANT_ID");
  if (!Number.isSafeInteger(input.grossCents) || input.grossCents < 0) throw new Error("INVALID_GROSS_CENTS");
  const currency = (input.currency ?? "USD").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("INVALID_CURRENCY");
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const periodId = periodIdFrom(occurredAt);
  const idempotencyKey = (input.idempotencyKey ?? input.saleId).trim();
  if (!SALE_ID.test(idempotencyKey)) throw new Error("INVALID_IDEMPOTENCY_KEY");
  const key = saleKey(input.tenantId, input.saleId);
  const idemKey = `${input.tenantId}:${idempotencyKey}`;
  const existingIdem = idempotency.get(idemKey);
  if (existingIdem) {
    if (existingIdem.saleId !== input.saleId || existingIdem.grossCents !== input.grossCents) {
      throw new Error("SALE_IDEMPOTENCY_CONFLICT");
    }
    const replayed = sales.get(saleKey(input.tenantId, existingIdem.saleId));
    if (!replayed) throw new Error("SALE_IDEMPOTENCY_CONFLICT");
    return { ...replayed, replayed: true, entries: listLedgerEntries({ tenantId: input.tenantId, saleId: existingIdem.saleId }) };
  }
  const existing = sales.get(key);
  if (existing) {
    if (existing.grossCents !== input.grossCents) throw new Error("SALE_REPLAY_CONFLICT");
    return { ...existing, replayed: true, entries: listLedgerEntries({ tenantId: input.tenantId, saleId: input.saleId }) };
  }

  const policy = currentPolicy();
  const allocation = allocateIrsFirstSale(input.grossCents, policy);
  const written: IrsFirstLedgerEntry[] = [];

  written.push(appendEntry({
    tenantId: input.tenantId,
    saleId: input.saleId,
    periodId,
    entryType: "SALE_RECORDED",
    amountCents: input.grossCents,
    currency,
    destination: null,
    remittanceStatus: null,
    payload: {
      productId: input.productId ?? null,
      occurredAt,
      policyVersion: policy.version,
      idempotencyKey,
      paymentsEnabled: false,
    },
  }));

  if (failNextReserveWrite) {
    failNextReserveWrite = false;
    appendEntry({
      tenantId: input.tenantId,
      saleId: input.saleId,
      periodId,
      entryType: "SALE_BLOCKED",
      amountCents: input.grossCents,
      currency,
      destination: null,
      remittanceStatus: null,
      payload: { reason: "RESERVE_WRITE_FAILED", operatingReleased: false },
    });
    throw new Error("IRS_FIRST_RESERVE_WRITE_FAILED");
  }

  written.push(appendEntry({
    tenantId: input.tenantId,
    saleId: input.saleId,
    periodId,
    entryType: "IRS_FIRST_GOVERNMENT_FUNDING_RESERVE",
    amountCents: allocation.reserveCents,
    currency,
    destination: null,
    remittanceStatus: null,
    payload: {
      reserveName: IRS_FIRST_RESERVE_NAME,
      irsFirstRate: policy.irsFirstRate,
      rounding: policy.rounding,
      splitState: allocation.splitState,
    },
  }));

  if (allocation.splitState === "RESERVED_SPLIT_PENDING_TAX_RATE") {
    written.push(appendEntry({
      tenantId: input.tenantId,
      saleId: input.saleId,
      periodId,
      entryType: "RESERVED_SPLIT_PENDING_TAX_RATE",
      amountCents: allocation.reserveCents,
      currency,
      destination: null,
      remittanceStatus: null,
      payload: { estimatedTaxRate: "UNSET", giftComputed: false, giftQueued: false },
    }));
  } else {
    written.push(appendEntry({
      tenantId: input.tenantId,
      saleId: input.saleId,
      periodId,
      entryType: "TAX_LIABILITY_RESERVE",
      amountCents: allocation.taxLiabilityCents ?? 0,
      currency,
      destination: TAX_DESTINATION,
      remittanceStatus: REMITTANCE_STATUS,
      payload: {
        estimatedTaxRate: policy.estimatedTaxRate,
        cappedAtReserve: true,
      },
    }));
    written.push(appendEntry({
      tenantId: input.tenantId,
      saleId: input.saleId,
      periodId,
      entryType: "PUBLIC_DEBT_GIFT",
      amountCents: allocation.publicDebtGiftCents ?? 0,
      currency,
      destination: GIFT_DESTINATION,
      remittanceStatus: REMITTANCE_STATUS,
      payload: { giftDestinationDetail: "U.S. Treasury Gifts to Reduce the Public Debt via Pay.gov" },
    }));
    queueRemittance({
      tenantId: input.tenantId,
      saleId: input.saleId,
      periodId,
      allocation: "TAX_LIABILITY_RESERVE",
      amountCents: allocation.taxLiabilityCents ?? 0,
      destination: TAX_DESTINATION,
    });
    queueRemittance({
      tenantId: input.tenantId,
      saleId: input.saleId,
      periodId,
      allocation: "PUBLIC_DEBT_GIFT",
      amountCents: allocation.publicDebtGiftCents ?? 0,
      destination: GIFT_DESTINATION,
    });
  }

  if (failNextOperatingWrite) {
    failNextOperatingWrite = false;
    appendEntry({
      tenantId: input.tenantId,
      saleId: input.saleId,
      periodId,
      entryType: "SALE_BLOCKED",
      amountCents: allocation.operatingCents,
      currency,
      destination: null,
      remittanceStatus: null,
      payload: { reason: "OPERATING_WRITE_FAILED", operatingReleased: false, reserveHeld: true },
    });
    throw new Error("IRS_FIRST_OPERATING_WRITE_FAILED");
  }

  written.push(appendEntry({
    tenantId: input.tenantId,
    saleId: input.saleId,
    periodId,
    entryType: "OPERATING_CAPITAL",
    amountCents: allocation.operatingCents,
    currency,
    destination: null,
    remittanceStatus: null,
    payload: { classifiedAfterReserve: true },
  }));
  written.push(appendEntry({
    tenantId: input.tenantId,
    saleId: input.saleId,
    periodId,
    entryType: "RETAINED_EARNINGS",
    amountCents: allocation.operatingCents,
    currency,
    destination: null,
    remittanceStatus: null,
    payload: {
      classifiedAfterReserve: true,
      separateFromIrsFirstReserve: true,
      separateFromTaxReserves: true,
      separateFromGifts: true,
      separateFromBankingCapital: true,
    },
  }));

  const recorded: RecordedMarketplaceSale = {
    saleId: input.saleId,
    tenantId: input.tenantId,
    grossCents: input.grossCents,
    reserveCents: allocation.reserveCents,
    operatingCents: allocation.operatingCents,
    splitState: allocation.splitState,
    taxLiabilityCents: allocation.taxLiabilityCents,
    publicDebtGiftCents: allocation.publicDebtGiftCents,
    operatingReleased: true,
    replayed: false,
    entries: written,
  };
  sales.set(key, recorded);
  idempotency.set(idemKey, { saleId: input.saleId, grossCents: input.grossCents });
  return recorded;
}

function salesInPeriod(periodId: string): RecordedMarketplaceSale[] {
  return [...sales.values()].filter(sale =>
    sale.entries.some(entry => entry.periodId === periodId && entry.entryType === "SALE_RECORDED"),
  );
}

export function recordPeriodTrueUp(input: {
  periodId: string;
  actualTaxesPaidCents: number;
  recordedBy: string;
  reviewerRole: string;
}): PeriodTrueUpResult {
  if (!PERIOD_ID.test(input.periodId)) throw new Error("INVALID_PERIOD_ID");
  if (!Number.isSafeInteger(input.actualTaxesPaidCents) || input.actualTaxesPaidCents < 0) {
    throw new Error("INVALID_ACTUAL_TAXES_PAID");
  }
  if (!["OWNER", "ADMIN"].includes(input.reviewerRole.toUpperCase())) {
    throw new Error("OWNER_OR_ADMIN_REQUIRED");
  }

  const periodSales = salesInPeriod(input.periodId);
  const reserveCents = periodSales.reduce((sum, sale) => sum + sale.reserveCents, 0);
  const previous = trueUps.get(input.periodId);
  const previouslyAllocatedTax = previous?.taxAllocatedCents
    ?? periodSales.reduce((sum, sale) => sum + (sale.taxLiabilityCents ?? 0), 0);
  const previouslyAllocatedGift = previous?.giftAllocatedCents
    ?? periodSales.reduce((sum, sale) => sum + (sale.publicDebtGiftCents ?? 0), 0);

  const taxAllocatedCents = Math.min(input.actualTaxesPaidCents, reserveCents);
  const giftAllocatedCents = Math.max(0, reserveCents - taxAllocatedCents);
  const shortfallCents = Math.max(0, input.actualTaxesPaidCents - reserveCents);
  const written: IrsFirstLedgerEntry[] = [];
  const currency = "USD";

  written.push(appendEntry({
    tenantId: "SOLVEX_OWNER",
    saleId: null,
    periodId: input.periodId,
    entryType: "PERIOD_TRUE_UP_TAX",
    amountCents: taxAllocatedCents,
    currency,
    destination: TAX_DESTINATION,
    remittanceStatus: REMITTANCE_STATUS,
    payload: {
      actualTaxesPaidCents: input.actualTaxesPaidCents,
      previousTaxAllocatedCents: previouslyAllocatedTax,
      correctionCents: taxAllocatedCents - previouslyAllocatedTax,
      recordedBy: input.recordedBy,
      historyEdited: false,
    },
  }));
  written.push(appendEntry({
    tenantId: "SOLVEX_OWNER",
    saleId: null,
    periodId: input.periodId,
    entryType: "PERIOD_TRUE_UP_GIFT",
    amountCents: giftAllocatedCents,
    currency,
    destination: GIFT_DESTINATION,
    remittanceStatus: REMITTANCE_STATUS,
    payload: {
      previousGiftAllocatedCents: previouslyAllocatedGift,
      correctionCents: giftAllocatedCents - previouslyAllocatedGift,
      giftNeverNegative: true,
      drawnFromGiftForShortfall: 0,
    },
  }));
  if (shortfallCents > 0) {
    written.push(appendEntry({
      tenantId: "SOLVEX_OWNER",
      saleId: null,
      periodId: input.periodId,
      entryType: "PERIOD_TRUE_UP_SHORTFALL",
      amountCents: shortfallCents,
      currency,
      destination: null,
      remittanceStatus: null,
      payload: {
        actualTaxesPaidCents: input.actualTaxesPaidCents,
        reserveCents,
        giftDrawnCents: 0,
      },
    }));
  }
  written.push(appendEntry({
    tenantId: "SOLVEX_OWNER",
    saleId: null,
    periodId: input.periodId,
    entryType: "GIFT_FINALIZED",
    amountCents: giftAllocatedCents,
    currency,
    destination: GIFT_DESTINATION,
    remittanceStatus: REMITTANCE_STATUS,
    payload: {
      finalizedAfterFiling: true,
      provisionalGiftClosed: true,
      automaticPayment: false,
    },
  }));

  queueRemittance({
    tenantId: "SOLVEX_OWNER",
    saleId: null,
    periodId: input.periodId,
    allocation: "TAX_LIABILITY_RESERVE",
    amountCents: Math.max(0, taxAllocatedCents - previouslyAllocatedTax),
    destination: TAX_DESTINATION,
  });
  queueRemittance({
    tenantId: "SOLVEX_OWNER",
    saleId: null,
    periodId: input.periodId,
    allocation: "PUBLIC_DEBT_GIFT",
    amountCents: Math.max(0, giftAllocatedCents - previouslyAllocatedGift),
    destination: GIFT_DESTINATION,
  });

  const result: PeriodTrueUpResult = {
    periodId: input.periodId,
    reserveCents,
    actualTaxesPaidCents: input.actualTaxesPaidCents,
    taxAllocatedCents,
    giftAllocatedCents,
    shortfallCents,
    entries: written,
  };
  trueUps.set(input.periodId, result);
  return result;
}

export function listLedgerEntries(filter: { tenantId?: string; saleId?: string } = {}): IrsFirstLedgerEntry[] {
  return entries.filter(entry => {
    if (filter.tenantId && entry.tenantId !== filter.tenantId) return false;
    if (filter.saleId && entry.saleId !== filter.saleId) return false;
    return true;
  }).map(entry => ({ ...entry, payload: { ...entry.payload } }));
}

export function listRemittanceQueue(filter: { tenantId?: string } = {}): IrsFirstRemittanceItem[] {
  return remittances.filter(item => !filter.tenantId || item.tenantId === filter.tenantId)
    .map(item => ({ ...item }));
}

export interface IrsFirstDerivedBalances {
  saleCount: number;
  grossCents: number;
  irsFirstReserveCents: number;
  estimatedTaxReserveCents: number;
  actualTaxLiabilityCents: number;
  pendingSplitCents: number;
  provisionalGiftCents: number;
  finalizedGiftCents: number;
  operatingCents: number;
  retainedEarningsCents: number;
  bankingCapitalCents: number;
  hashChainValid: boolean;
}

function sumEntries(type: IrsFirstEntryType, chain: IrsFirstLedgerEntry[] = entries): number {
  return chain.filter(entry => entry.entryType === type).reduce((sum, entry) => sum + entry.amountCents, 0);
}

export function deriveIrsFirstBalances(chain: IrsFirstLedgerEntry[] = entries): IrsFirstDerivedBalances {
  const hashChainValid = verifyIrsFirstHashChain(chain);
  if (!hashChainValid) {
    throw new Error("LEDGER_HASH_CHAIN_INVALID");
  }
  const finalizedGiftCents = sumEntries("GIFT_FINALIZED", chain);
  const provisionalGiftCents = Math.max(0, sumEntries("PUBLIC_DEBT_GIFT", chain) + sumEntries("PERIOD_TRUE_UP_GIFT", chain) - finalizedGiftCents);
  return {
    saleCount: chain.filter(entry => entry.entryType === "SALE_RECORDED").length,
    grossCents: sumEntries("SALE_RECORDED", chain),
    irsFirstReserveCents: sumEntries("IRS_FIRST_GOVERNMENT_FUNDING_RESERVE", chain),
    estimatedTaxReserveCents: sumEntries("TAX_LIABILITY_RESERVE", chain),
    actualTaxLiabilityCents: chain
      .filter(entry => entry.entryType === "PERIOD_TRUE_UP_TAX")
      .reduce((sum, entry) => sum + Number(entry.payload.actualTaxesPaidCents ?? entry.amountCents), 0),
    pendingSplitCents: sumEntries("RESERVED_SPLIT_PENDING_TAX_RATE", chain),
    provisionalGiftCents,
    finalizedGiftCents,
    operatingCents: sumEntries("OPERATING_CAPITAL", chain),
    retainedEarningsCents: sumEntries("RETAINED_EARNINGS", chain),
    bankingCapitalCents: bankingCapitalEntries.reduce((sum, entry) => sum + entry.amountCents, 0),
    hashChainValid,
  };
}

export function fundBankingCapital(_input: { amountCents: number; source: string }): never {
  appendBankingCapitalBlocked("BANKING_CAPITAL_FUNDING_RULE_UNSET");
  throw new Error("BANKING_CAPITAL_FUNDING_RULE_UNSET");
}

function appendBankingCapitalBlocked(reason: string): void {
  const previousHash = bankingCapitalEntries.length === 0
    ? GENESIS_HASH
    : bankingCapitalEntries[bankingCapitalEntries.length - 1]!.entryHash;
  const recordedAt = new Date().toISOString();
  const unsigned = {
    tenantId: "SOLVEX_OWNER",
    saleId: null,
    periodId: null,
    entryType: "BANKING_CAPITAL_BLOCKED" as const,
    amountCents: 0,
    currency: "USD",
    destination: null,
    remittanceStatus: null,
    payload: {
      reason,
      fundingRule: "UNSET",
      takenFromIrsFirstReserve: false,
      takenFromRetainedEarnings: false,
    },
    previousHash,
    recordedAt,
  };
  bankingCapitalEntries.push({
    sequence: bankingCapitalEntries.length + 1,
    entryId: randomUUID(),
    ...unsigned,
    entryHash: sha256Hex(`${previousHash}\n${digestCanonical(unsigned)}`),
  });
}

export function irsFirstReconciliationReport() {
  const balances = deriveIrsFirstBalances();
  return {
    ...balances,
    accounts: {
      irsFirstReserveCents: balances.irsFirstReserveCents,
      estimatedTaxReserveCents: balances.estimatedTaxReserveCents,
      actualTaxLiabilityCents: balances.actualTaxLiabilityCents,
      provisionalGiftCents: balances.provisionalGiftCents,
      finalizedGiftCents: balances.finalizedGiftCents,
      retainedEarningsCents: balances.retainedEarningsCents,
      bankingCapitalCents: balances.bankingCapitalCents,
    },
    retainedEarningsEqualsOperatingRemainder: balances.retainedEarningsCents === balances.operatingCents,
    bankingCapitalSeparated: balances.bankingCapitalCents === 0,
    automaticPayments: false as const,
    paymentsEnabled: false as const,
    remittanceExecuted: false as const,
  };
}

export function irsFirstAdminSummary(): {
  policyVersion: string;
  estimatedTaxRate: number | "UNSET";
  reserveName: typeof IRS_FIRST_RESERVE_NAME;
  saleCount: number;
  grossCents: number;
  reserveCents: number;
  operatingCents: number;
  pendingSplitCents: number;
  taxLiabilityCents: number;
  publicDebtGiftCents: number;
  retainedEarningsCents: number;
  bankingCapitalCents: number;
  accounts: IrsFirstDerivedBalances;
  remittancePendingCount: number;
  automaticPayments: false;
  hashChainValid: boolean;
  paymentsEnabled: false;
} {
  const policy = currentPolicy();
  const balances = deriveIrsFirstBalances();
  return {
    policyVersion: policy.version,
    estimatedTaxRate: policy.estimatedTaxRate ?? "UNSET",
    reserveName: IRS_FIRST_RESERVE_NAME,
    saleCount: balances.saleCount,
    grossCents: balances.grossCents,
    reserveCents: balances.irsFirstReserveCents,
    operatingCents: balances.operatingCents,
    pendingSplitCents: balances.pendingSplitCents,
    taxLiabilityCents: balances.estimatedTaxReserveCents,
    publicDebtGiftCents: balances.provisionalGiftCents + balances.finalizedGiftCents,
    retainedEarningsCents: balances.retainedEarningsCents,
    bankingCapitalCents: balances.bankingCapitalCents,
    accounts: balances,
    remittancePendingCount: remittances.filter(item => item.status === REMITTANCE_STATUS).length,
    automaticPayments: false,
    hashChainValid: balances.hashChainValid,
    paymentsEnabled: false,
  };
}

export function marketplaceSalePathStatus(): {
  livePaymentPath: false;
  liveMarketplaceSalePath: false;
  canonicalSaleEventsConnected: true;
  ledgerHook: "recordMarketplaceSale";
  paymentsEnabled: false;
} {
  return {
    livePaymentPath: false,
    liveMarketplaceSalePath: false,
    canonicalSaleEventsConnected: true,
    ledgerHook: "recordMarketplaceSale",
    paymentsEnabled: false,
  };
}
