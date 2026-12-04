import { mapSaasToSap, mapSapToSaas, type CanonicalSalesOrder, ConnectorPayloadError } from "./sap-saas-connector.js";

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
  return JSON.stringify(order);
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
