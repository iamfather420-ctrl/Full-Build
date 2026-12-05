import { createHash } from "node:crypto";

export type ConnectorDirection = "SAP_TO_SAAS" | "SAAS_TO_SAP";
export type CanonicalSalesOrder = {
  salesOrderId: string;
  customerId: string;
  customerPurchaseOrder: string;
  currency: string;
  requestedDeliveryDate: string;
  items: Array<{ lineId: string; materialId: string; quantity: number; unit: string; netAmount: number }>;
};

export class ConnectorPayloadError extends Error {
  constructor(message: string) { super(message); this.name = "ConnectorPayloadError"; }
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ConnectorPayloadError(label + " must be an object.");
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max = 128): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) throw new ConnectorPayloadError(label + " must be a non-empty string of at most " + max + " characters.");
  return value.trim();
}
function isoDate(value: unknown, label: string): string {
  const raw = text(value, label, 40);
  let candidate = raw;
  const sapDate = /^\/Date\((-?\d+)(?:[+-]\d+)?\)\/$/.exec(raw);
  if (sapDate) {
    const parsed = new Date(Number(sapDate[1]));
    if (Number.isNaN(parsed.getTime())) throw new ConnectorPayloadError(label + " contains an invalid SAP date.");
    candidate = parsed.toISOString().slice(0, 10);
  } else if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) throw new ConnectorPayloadError(label + " contains an invalid ISO date-time.");
    candidate = parsed.toISOString().slice(0, 10);
  }
  let normalized = "";
  try { normalized = new Date(candidate + "T00:00:00.000Z").toISOString().slice(0, 10); } catch { normalized = ""; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate) || normalized !== candidate) throw new ConnectorPayloadError(label + " must be a real SAP date or YYYY-MM-DD date.");
  return candidate;
}
function money(value: unknown, label: string): number {
  const parsed = typeof value === "number" ? value :
    typeof value === "string" && /^\d+(?:\.\d{1,2})?$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || Math.abs(Math.round(parsed * 100) - parsed * 100) > 1e-8) {
    throw new ConnectorPayloadError(label + " must be a non-negative amount with at most two decimal places.");
  }
  return parsed;
}
function quantity(value: unknown, label: string): number {
  const parsed = typeof value === "number" ? value :
    typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1_000_000) throw new ConnectorPayloadError(label + " must be greater than zero and no more than 1,000,000.");
  return parsed;
}
function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new ConnectorPayloadError("payload must be valid JSON data.");
    return encoded;
  }
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  const object = value as Record<string, unknown>;
  return "{" + Object.keys(object).sort().map(key => JSON.stringify(key) + ":" + stableJson(object[key])).join(",") + "}";
}
function hash(value: unknown): string {
  let serialized: string;
  try { serialized = stableJson(value); } catch { throw new ConnectorPayloadError("payload must be valid JSON data."); }
  return createHash("sha256").update(serialized).digest("hex");
}
function canonical(value: unknown): CanonicalSalesOrder {
  const root = record(value, "Canonical SaaS order");
  const allowed = ["salesOrderId", "customerId", "customerPurchaseOrder", "currency", "requestedDeliveryDate", "items"];
  if (Object.keys(root).some(key => !allowed.includes(key))) throw new ConnectorPayloadError("Canonical SaaS order contains an unmapped field.");
  if (!Array.isArray(root.items) || root.items.length < 1 || root.items.length > 500) throw new ConnectorPayloadError("items must contain 1 to 500 entries.");
  const currency = text(root.currency, "currency", 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new ConnectorPayloadError("currency must be a three-letter ISO currency code.");
  return {
    salesOrderId: text(root.salesOrderId, "salesOrderId"),
    customerId: text(root.customerId, "customerId"),
    customerPurchaseOrder: text(root.customerPurchaseOrder, "customerPurchaseOrder"),
    currency,
    requestedDeliveryDate: isoDate(root.requestedDeliveryDate, "requestedDeliveryDate"),
    items: root.items.map((item, index) => {
      const row = record(item, "items[" + index + "]");
      const fields = ["lineId", "materialId", "quantity", "unit", "netAmount"];
      if (Object.keys(row).some(key => !fields.includes(key))) throw new ConnectorPayloadError("items[" + index + "] contains an unmapped field.");
      return {
        lineId: text(row.lineId, "items[" + index + "].lineId", 12),
        materialId: text(row.materialId, "items[" + index + "].materialId"),
        quantity: quantity(row.quantity, "items[" + index + "].quantity"),
        unit: text(row.unit, "items[" + index + "].unit", 12).toUpperCase(),
        netAmount: money(row.netAmount, "items[" + index + "].netAmount"),
      };
    }),
  };
}

export function mapSapToSaas(payload: unknown): CanonicalSalesOrder {
  const envelope = record(payload, "SAP payload");
  const hasODataEnvelope = Object.prototype.hasOwnProperty.call(envelope, "d");
  if (hasODataEnvelope && Object.keys(envelope).some(key => key !== "d")) throw new ConnectorPayloadError("SAP OData envelope contains an unmapped field.");
  const sap = hasODataEnvelope ? record(envelope.d, "SAP OData d") : envelope;
  const allowed = ["SalesOrder", "SoldToParty", "PurchaseOrderByCustomer", "TransactionCurrency", "RequestedDeliveryDate", "to_Item", "__metadata"];
  if (Object.keys(sap).some(key => !allowed.includes(key))) throw new ConnectorPayloadError("SAP payload contains an unmapped top-level field.");
  const itemNav = record(sap.to_Item, "SAP to_Item");
  if (Object.keys(itemNav).some(key => key !== "results" && key !== "__metadata") || !Array.isArray(itemNav.results)) throw new ConnectorPayloadError("SAP to_Item.results is required.");
  const items = itemNav.results.map((raw, index) => {
    const item = record(raw, "SAP item " + index);
    const fields = ["SalesOrderItem", "Material", "RequestedQuantity", "RequestedQuantityUnit", "NetAmount", "__metadata"];
    if (Object.keys(item).some(key => !fields.includes(key))) throw new ConnectorPayloadError("SAP item contains an unmapped field.");
    return { lineId: item.SalesOrderItem, materialId: item.Material, quantity: item.RequestedQuantity, unit: item.RequestedQuantityUnit, netAmount: item.NetAmount };
  });
  return canonical({
    salesOrderId: sap.SalesOrder,
    customerId: sap.SoldToParty,
    customerPurchaseOrder: sap.PurchaseOrderByCustomer,
    currency: sap.TransactionCurrency,
    requestedDeliveryDate: sap.RequestedDeliveryDate,
    items,
  });
}

export function mapSaasToSap(payload: unknown): Record<string, unknown> {
  const order = canonical(payload);
  return {
    SalesOrder: order.salesOrderId,
    SoldToParty: order.customerId,
    PurchaseOrderByCustomer: order.customerPurchaseOrder,
    TransactionCurrency: order.currency,
    RequestedDeliveryDate: order.requestedDeliveryDate,
    to_Item: { results: order.items.map(item => ({
      SalesOrderItem: item.lineId,
      Material: item.materialId,
      RequestedQuantity: item.quantity,
      RequestedQuantityUnit: item.unit,
      NetAmount: item.netAmount,
    })) },
  };
}

export function stablePayloadDigest(value: unknown): string {
  return hash(value);
}

export function runConnectorSandbox(direction: ConnectorDirection, payload: unknown) {
  if (direction !== "SAP_TO_SAAS" && direction !== "SAAS_TO_SAP") throw new ConnectorPayloadError("direction must be SAP_TO_SAAS or SAAS_TO_SAP.");
  const inputSha256 = hash(payload);
  const mapped = direction === "SAP_TO_SAAS" ? mapSapToSaas(payload) : mapSaasToSap(payload);
  const outputSha256 = hash(mapped);
  return {
    contract: "SOLVEX_JIT_SAP_SAAS_CONNECTOR_SANDBOX_V1",
    state: "PAYLOAD_VALIDATED",
    executionMode: "LOCAL_MAPPING_ONLY",
    direction,
    mappingVersion: "1.0.0",
    inputSha256,
    outputSha256,
    mappedPayload: mapped,
    externalSystemsContacted: false,
    persisted: false,
    productionWriteAuthorized: false,
    releaseAuthorized: false,
  };
}
