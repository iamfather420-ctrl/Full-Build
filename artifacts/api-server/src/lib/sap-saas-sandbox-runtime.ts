import { mapSaasToSap, mapSapToSaas, stablePayloadDigest, type CanonicalSalesOrder, ConnectorPayloadError } from "./sap-saas-connector.js";

export type DeliveryOutcome = "APPLIED" | "DUPLICATE" | "STALE" | "QUARANTINED" | "RECONCILED";

type Delivery = {
  idempotencyKey: string;
  orderId: string;
  digest: string;
  sourceVersion: number;
  state: "APPLIED" | "QUARANTINED";
};

type MappingVersion = { version: number; fields: Record<string, string> };

type TenantState = {
  deliveries: Map<string, Delivery>;
  orders: Map<string, { sourceVersion: number; digest: string }>;
  quarantine: Map<string, { reason: string; promoted: false }>;
  secrets: Record<string, string>;
  payloads: unknown[];
  mappings: MappingVersion[];
  currentMappingVersion: number;
  audit: string[];
};

function digestOf(order: CanonicalSalesOrder): string {
  return stablePayloadDigest(order);
}

export class SapSandboxRuntime {
  readonly externalSystemsContacted = false;
  readonly productionWriteAuthorized = false;
  private readonly tenants = new Map<string, TenantState>();

  private tenant(id: string): TenantState {
    const existing = this.tenants.get(id);
    if (existing) return existing;
    const created: TenantState = {
      deliveries: new Map(),
      orders: new Map(),
      quarantine: new Map(),
      secrets: {},
      payloads: [],
      mappings: [],
      currentMappingVersion: 0,
      audit: [],
    };
    this.tenants.set(id, created);
    return created;
  }

  roundTrip(sapPayload: unknown): { canonical: CanonicalSalesOrder; restoredSalesOrder: string; restoredMaterial: string; restoredLine: string } {
    const canonical = mapSapToSaas(sapPayload);
    const restored = mapSaasToSap(canonical);
    const item = (restored.to_Item as { results: Array<Record<string, unknown>> }).results[0];
    return {
      canonical,
      restoredSalesOrder: String(restored.SalesOrder),
      restoredMaterial: String(item.Material),
      restoredLine: String(item.SalesOrderItem),
    };
  }

  deliver(tenantId: string, idempotencyKey: string, order: CanonicalSalesOrder, sourceVersion: number): { outcome: DeliveryOutcome; businessTransactions: number } {
    const tenant = this.tenant(tenantId);
    const digest = digestOf(order);
    const existing = tenant.deliveries.get(idempotencyKey);
    if (existing) {
      if (existing.digest !== digest) throw new ConnectorPayloadError("IDEMPOTENCY_CONFLICT");
      tenant.audit.push("DUPLICATE_SUPPRESSED:" + idempotencyKey);
      return { outcome: "DUPLICATE", businessTransactions: tenant.orders.size };
    }
    const current = tenant.orders.get(order.salesOrderId);
    if (current && sourceVersion < current.sourceVersion) {
      tenant.audit.push("STALE_REJECTED:" + order.salesOrderId + ":" + sourceVersion);
      return { outcome: "STALE", businessTransactions: tenant.orders.size };
    }
    if (current && sourceVersion === current.sourceVersion && current.digest !== digest) {
      const qid = order.salesOrderId + ":" + sourceVersion;
      tenant.quarantine.set(qid, { reason: "BUSINESS_CONFLICT", promoted: false });
      tenant.audit.push("QUARANTINED:" + qid);
      return { outcome: "QUARANTINED", businessTransactions: tenant.orders.size };
    }
    tenant.deliveries.set(idempotencyKey, { idempotencyKey, orderId: order.salesOrderId, digest, sourceVersion, state: "APPLIED" });
    tenant.orders.set(order.salesOrderId, { sourceVersion, digest });
    tenant.payloads.push(order);
    tenant.audit.push("APPLIED:" + idempotencyKey + ":" + sourceVersion);
    return { outcome: "APPLIED", businessTransactions: tenant.orders.size };
  }

  loseAckAfterTargetAcceptance(tenantId: string, idempotencyKey: string, order: CanonicalSalesOrder, sourceVersion: number): { ackLost: true; businessTransactions: number } {
    const applied = this.deliver(tenantId, idempotencyKey, order, sourceVersion);
    if (applied.outcome !== "APPLIED") throw new ConnectorPayloadError("expected the first target acceptance to apply once");
    this.tenant(tenantId).audit.push("ACK_LOST:" + idempotencyKey);
    return { ackLost: true, businessTransactions: applied.businessTransactions };
  }

  retryAfterLostAck(tenantId: string, idempotencyKey: string, order: CanonicalSalesOrder, sourceVersion: number): { outcome: DeliveryOutcome; businessTransactions: number } {
    const before = this.tenant(tenantId).orders.size;
    const result = this.deliver(tenantId, idempotencyKey, order, sourceVersion);
    if (result.outcome !== "DUPLICATE" || result.businessTransactions !== before) {
      throw new ConnectorPayloadError("retry created another business transaction");
    }
    this.tenant(tenantId).audit.push("RECONCILED:" + idempotencyKey);
    return { outcome: "RECONCILED", businessTransactions: result.businessTransactions };
  }

  putSecret(tenantId: string, name: string, value: string): void {
    this.tenant(tenantId).secrets[name] = value;
    this.tenant(tenantId).audit.push("SECRET_STORED:" + name);
  }

  readTenant(actorTenantId: string, targetTenantId: string): { secrets: Record<string, string>; payloadCount: number } {
    if (actorTenantId !== targetTenantId) throw new ConnectorPayloadError("TENANT_ISOLATION");
    const tenant = this.tenant(targetTenantId);
    return { secrets: { ...tenant.secrets }, payloadCount: tenant.payloads.length };
  }

  redact(record: Record<string, unknown>): string {
    const hidden = /secret|password|token|authorization|credential|apiKey/i;
    const walk = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(walk);
      if (!value || typeof value !== "object") return value;
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        out[key] = hidden.test(key) ? "[REDACTED]" : walk(inner);
      }
      return out;
    };
    return JSON.stringify(walk(record));
  }

  quarantineUnknownField(tenantId: string, payload: Record<string, unknown>): { state: "QUARANTINED"; autoPromoted: false } {
    try {
      mapSapToSaas(payload);
    } catch (error) {
      if (!(error instanceof ConnectorPayloadError)) throw error;
      const id = "unknown-field";
      this.tenant(tenantId).quarantine.set(id, { reason: error.message, promoted: false });
      this.tenant(tenantId).audit.push("QUARANTINED:" + id);
      return { state: "QUARANTINED", autoPromoted: false };
    }
    throw new ConnectorPayloadError("unknown field was accepted");
  }

  promoteQuarantine(tenantId: string, id: string, humanApproval: boolean): { promoted: false } {
    const item = this.tenant(tenantId).quarantine.get(id);
    if (!item) throw new ConnectorPayloadError("quarantine item does not exist");
    if (!humanApproval) {
      this.tenant(tenantId).audit.push("PROMOTION_REFUSED:" + id);
      return { promoted: false };
    }
    throw new ConnectorPayloadError("HUMAN_PROMOTION_NOT_AUTHORIZED_IN_SANDBOX");
  }

  publishMapping(tenantId: string, version: number, fields: Record<string, string>): void {
    const tenant = this.tenant(tenantId);
    if (tenant.mappings.some(item => item.version === version)) throw new ConnectorPayloadError("mapping version already exists");
    tenant.mappings.push({ version, fields: { ...fields } });
    tenant.currentMappingVersion = version;
    tenant.audit.push("MAPPING_PUBLISHED:" + version);
  }

  rollbackMapping(tenantId: string): { currentVersion: number; auditLength: number; historyVersions: number[] } {
    const tenant = this.tenant(tenantId);
    const prior = [...tenant.mappings].reverse().find(item => item.version < tenant.currentMappingVersion);
    if (!prior) throw new ConnectorPayloadError("no prior mapping version");
    tenant.currentMappingVersion = prior.version;
    tenant.audit.push("MAPPING_ROLLED_BACK:" + prior.version);
    return {
      currentVersion: tenant.currentMappingVersion,
      auditLength: tenant.audit.length,
      historyVersions: tenant.mappings.map(item => item.version),
    };
  }
}

const acceptanceSap = {
  SalesOrder: "50001234",
  SoldToParty: "100045",
  PurchaseOrderByCustomer: "PO-7788",
  TransactionCurrency: "USD",
  RequestedDeliveryDate: "2026-12-18",
  to_Item: { results: [{ SalesOrderItem: "000010", Material: "MAT-100", RequestedQuantity: 12, RequestedQuantityUnit: "EA", NetAmount: 1499.95 }] },
};
const acceptanceSaas: CanonicalSalesOrder = {
  salesOrderId: "50001234",
  customerId: "100045",
  customerPurchaseOrder: "PO-7788",
  currency: "USD",
  requestedDeliveryDate: "2026-12-18",
  items: [{ lineId: "000010", materialId: "MAT-100", quantity: 12, unit: "EA", netAmount: 1499.95 }],
};

export type AcceptanceCaseReceipt = { id: string; name: string; passed: boolean; observed: string };

export function runAcceptanceReceipt(): {
  contract: "SOLVEX_JIT_SAP_SAAS_ACCEPTANCE_V1";
  externalSystemsContacted: false;
  persisted: false;
  productionWriteAuthorized: false;
  releaseAuthorized: false;
  cases: AcceptanceCaseReceipt[];
} {
  const cases: AcceptanceCaseReceipt[] = [];
  const record = (id: string, name: string, check: () => string) => {
    try {
      cases.push({ id, name, passed: true, observed: check() });
    } catch (error) {
      const observed = error instanceof Error ? error.message : "failed";
      cases.push({ id, name, passed: false, observed });
    }
  };
  record("1", "round-trip preserves order, line, and material identifiers", () => {
    const trip = new SapSandboxRuntime().roundTrip(acceptanceSap);
    if (trip.restoredSalesOrder !== "50001234" || trip.restoredLine !== "000010" || trip.restoredMaterial !== "MAT-100") {
      throw new Error("identity was not preserved");
    }
    return "salesOrder=50001234 line=000010 material=MAT-100";
  });
  record("2", "invalid dates, negative amounts, and unknown fields are rejected", () => {
    const runtime = new SapSandboxRuntime();
    let rejected = 0;
    for (const attempt of [
      () => mapSaasToSap({ ...acceptanceSaas, requestedDeliveryDate: "2026-02-31" }),
      () => mapSaasToSap({ ...acceptanceSaas, items: [{ ...acceptanceSaas.items[0], netAmount: -1 }] }),
    ]) {
      try { attempt(); } catch (error) {
        if (!(error instanceof ConnectorPayloadError)) throw error;
        rejected += 1;
      }
    }
    const quarantined = runtime.quarantineUnknownField("tenant-a", { ...acceptanceSap, SecretField: "do-not-drop" });
    if (rejected !== 2 || quarantined.state !== "QUARANTINED") throw new Error("invalid payload was accepted");
    return "invalid-date=rejected negative-amount=rejected unknown-field=quarantined";
  });
  record("3", "canonical digest is independent of JSON key order", () => {
    const reordered = {
      to_Item: { results: [{ NetAmount: 1499.95, RequestedQuantityUnit: "EA", RequestedQuantity: 12, Material: "MAT-100", SalesOrderItem: "000010" }] },
      RequestedDeliveryDate: "2026-12-18", TransactionCurrency: "USD", PurchaseOrderByCustomer: "PO-7788",
      SoldToParty: "100045", SalesOrder: "50001234",
    };
    const left = stablePayloadDigest(acceptanceSap);
    const right = stablePayloadDigest(reordered);
    if (left !== right) throw new Error("digest changed with key order");
    return left;
  });
  record("4", "duplicate idempotency key does not create a second transaction", () => {
    const runtime = new SapSandboxRuntime();
    const first = runtime.deliver("tenant-a", "idem-1", acceptanceSaas, 1);
    const second = runtime.deliver("tenant-a", "idem-1", acceptanceSaas, 1);
    let conflict = false;
    try { runtime.deliver("tenant-a", "idem-1", { ...acceptanceSaas, customerPurchaseOrder: "PO-OTHER" }, 1); }
    catch (error) { conflict = error instanceof ConnectorPayloadError && error.message === "IDEMPOTENCY_CONFLICT"; }
    if (first.outcome !== "APPLIED" || second.outcome !== "DUPLICATE" || second.businessTransactions !== 1 || !conflict) {
      throw new Error("idempotency contract failed");
    }
    return "applied=1 duplicate=suppressed conflict=rejected";
  });
  record("5", "stale source version cannot overwrite newer state", () => {
    const runtime = new SapSandboxRuntime();
    runtime.deliver("tenant-a", "idem-v2", acceptanceSaas, 2);
    const stale = runtime.deliver("tenant-a", "idem-v1", acceptanceSaas, 1);
    if (stale.outcome !== "STALE" || stale.businessTransactions !== 1) throw new Error("stale write was applied");
    return "version2=applied version1=stale transactions=1";
  });
  record("6", "lost acknowledgement retry does not create a second transaction", () => {
    const runtime = new SapSandboxRuntime();
    const lost = runtime.loseAckAfterTargetAcceptance("tenant-a", "idem-timeout", acceptanceSaas, 1);
    const retry = runtime.retryAfterLostAck("tenant-a", "idem-timeout", acceptanceSaas, 1);
    if (!lost.ackLost || retry.outcome !== "RECONCILED" || retry.businessTransactions !== 1) throw new Error("retry duplicated the transaction");
    return "ackLost=true retry=reconciled transactions=1";
  });
  record("7", "tenant isolation prevents cross-tenant reads", () => {
    const runtime = new SapSandboxRuntime();
    runtime.putSecret("tenant-a", "sapCredential", "tenant-a-secret-value");
    runtime.deliver("tenant-a", "idem-a", acceptanceSaas, 1);
    let isolated = false;
    try { runtime.readTenant("tenant-b", "tenant-a"); }
    catch (error) { isolated = error instanceof ConnectorPayloadError && error.message === "TENANT_ISOLATION"; }
    const own = runtime.readTenant("tenant-a", "tenant-a");
    if (!isolated || own.payloadCount !== 1) throw new Error("cross-tenant read was allowed");
    return "crossTenant=rejected ownerPayloads=1";
  });
  record("8", "secrets are redacted and absent from output", () => {
    const secret = "tenant-a-secret-value";
    const rendered = new SapSandboxRuntime().redact({ salesOrderId: "50001234", sapCredential: secret, nested: { apiKey: "another-secret", unit: "EA" } });
    if (rendered.includes(secret) || rendered.includes("another-secret") || !rendered.includes("[REDACTED]")) {
      throw new Error("secret material remained in output");
    }
    return "secretValues=absent redactionMarker=present";
  });
  record("9", "quarantine cannot be promoted inside the sandbox", () => {
    const runtime = new SapSandboxRuntime();
    const quarantined = runtime.quarantineUnknownField("tenant-a", { ...acceptanceSap, SecretField: "do-not-drop" });
    const refused = runtime.promoteQuarantine("tenant-a", "unknown-field", false);
    let humanBlocked = false;
    try { runtime.promoteQuarantine("tenant-a", "unknown-field", true); }
    catch (error) { humanBlocked = error instanceof ConnectorPayloadError && error.message === "HUMAN_PROMOTION_NOT_AUTHORIZED_IN_SANDBOX"; }
    if (quarantined.state !== "QUARANTINED" || quarantined.autoPromoted !== false || refused.promoted !== false || !humanBlocked) {
      throw new Error("quarantine could be promoted");
    }
    return "state=QUARANTINED autoPromoted=false humanApproval=blocked";
  });
  record("10", "rollback restores the prior mapping and keeps audit history", () => {
    const runtime = new SapSandboxRuntime();
    runtime.publishMapping("tenant-a", 1, { SalesOrder: "salesOrderId" });
    runtime.publishMapping("tenant-a", 2, { SalesOrder: "salesOrderId", Extra: "customerPurchaseOrder" });
    const rolled = runtime.rollbackMapping("tenant-a");
    if (rolled.currentVersion !== 1 || rolled.historyVersions.join(",") !== "1,2" || rolled.auditLength !== 3) {
      throw new Error("rollback deleted history or did not restore version 1");
    }
    return "currentVersion=1 history=1,2 auditLength=3";
  });
  return {
    contract: "SOLVEX_JIT_SAP_SAAS_ACCEPTANCE_V1",
    externalSystemsContacted: false,
    persisted: false,
    productionWriteAuthorized: false,
    releaseAuthorized: false,
    cases,
  };
}
