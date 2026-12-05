import assert from "node:assert/strict";
import { test } from "node:test";
import { ConnectorPayloadError, mapSapToSaas, mapSaasToSap, runConnectorSandbox } from "./sap-saas-connector.js";
import { SapSandboxRuntime, runAcceptanceReceipt } from "./sap-saas-sandbox-runtime.js";

const sap = {
  SalesOrder: "50001234",
  SoldToParty: "100045",
  PurchaseOrderByCustomer: "PO-7788",
  TransactionCurrency: "USD",
  RequestedDeliveryDate: "2026-12-18",
  to_Item: { results: [{ SalesOrderItem: "000010", Material: "MAT-100", RequestedQuantity: 12, RequestedQuantityUnit: "EA", NetAmount: 1499.95 }] },
};
const saas = {
  salesOrderId: "50001234", customerId: "100045", customerPurchaseOrder: "PO-7788",
  currency: "USD", requestedDeliveryDate: "2026-12-18",
  items: [{ lineId: "000010", materialId: "MAT-100", quantity: 12, unit: "EA", netAmount: 1499.95 }],
};

test("maps SAP OData sales order into canonical SaaS order", () => {
  assert.deepEqual(mapSapToSaas(sap), saas);
});
test("accepts SAP OData v2 d envelope and date-time values", () => {
  const wrapped = { d: { ...sap, RequestedDeliveryDate: "2026-12-18T00:00:00" } };
  assert.deepEqual(mapSapToSaas(wrapped), saas);
});
test("maps canonical SaaS order back into SAP OData shape", () => {
  const result = mapSaasToSap(saas) as unknown as typeof sap;
  assert.equal(result.SalesOrder, sap.SalesOrder);
  assert.equal(result.to_Item.results[0].Material, "MAT-100");
  assert.equal(result.to_Item.results[0].SalesOrderItem, "000010");
});
test("sandbox produces deterministic payload digests and never writes externally", () => {
  const a = runConnectorSandbox("SAP_TO_SAAS", sap);
  const b = runConnectorSandbox("SAP_TO_SAAS", sap);
  assert.equal(a.outputSha256, b.outputSha256);
  assert.match(a.inputSha256, /^[a-f0-9]{64}$/);
  assert.equal(a.state, "PAYLOAD_VALIDATED");
  assert.equal(a.externalSystemsContacted, false);
  assert.equal(a.persisted, false);
  assert.equal(a.productionWriteAuthorized, false);
});
test("canonical payload digest is stable across object key ordering", () => {
  const reordered = {
    to_Item: { results: [{ NetAmount: 1499.95, RequestedQuantityUnit: "EA", RequestedQuantity: 12, Material: "MAT-100", SalesOrderItem: "000010" }] },
    RequestedDeliveryDate: "2026-12-18", TransactionCurrency: "USD", PurchaseOrderByCustomer: "PO-7788",
    SoldToParty: "100045", SalesOrder: "50001234",
  };
  assert.equal(runConnectorSandbox("SAP_TO_SAAS", sap).inputSha256, runConnectorSandbox("SAP_TO_SAAS", reordered).inputSha256);
});
test("rejects unmapped SAP fields rather than silently dropping them", () => {
  assert.throws(() => mapSapToSaas({ ...sap, SecretField: "do-not-drop" }), ConnectorPayloadError);
});
test("accepts SAP OData decimal strings and normalizes them", () => {
  const stringDecimals = { ...sap, to_Item: { results: [{ ...sap.to_Item.results[0], RequestedQuantity: "12", NetAmount: "1499.95" }] } };
  assert.deepEqual(mapSapToSaas(stringDecimals), saas);
});
test("rejects invalid dates and negative amounts", () => {
  assert.throws(() => mapSaasToSap({ ...saas, requestedDeliveryDate: "2026-02-31" }), ConnectorPayloadError);
  assert.throws(() => mapSaasToSap({ ...saas, items: [{ ...saas.items[0], netAmount: -1 }] }), ConnectorPayloadError);
});

test("acceptance 1: bidirectional round-trip preserves order and line identity", () => {
  const trip = new SapSandboxRuntime().roundTrip(sap);
  assert.equal(trip.restoredSalesOrder, "50001234");
  assert.equal(trip.restoredMaterial, "MAT-100");
  assert.equal(trip.restoredLine, "000010");
  assert.equal(trip.canonical.customerId, "100045");
});

test("acceptance 4: duplicate idempotency key does not create a second transaction", () => {
  const runtime = new SapSandboxRuntime();
  const first = runtime.deliver("tenant-a", "idem-1", saas, 1);
  const second = runtime.deliver("tenant-a", "idem-1", saas, 1);
  assert.equal(first.outcome, "APPLIED");
  assert.equal(second.outcome, "DUPLICATE");
  assert.equal(second.businessTransactions, 1);
  assert.throws(() => runtime.deliver("tenant-a", "idem-1", { ...saas, customerPurchaseOrder: "PO-OTHER" }, 1), /IDEMPOTENCY_CONFLICT/);
  assert.equal(runtime.externalSystemsContacted, false);
});

test("acceptance 5: stale source versions cannot overwrite newer state", () => {
  const runtime = new SapSandboxRuntime();
  assert.equal(runtime.deliver("tenant-a", "idem-v2", saas, 2).outcome, "APPLIED");
  const stale = runtime.deliver("tenant-a", "idem-v1", saas, 1);
  assert.equal(stale.outcome, "STALE");
  assert.equal(stale.businessTransactions, 1);
});

test("acceptance 6: lost ack is reconciled by retry without a second apply", () => {
  const runtime = new SapSandboxRuntime();
  const lost = runtime.loseAckAfterTargetAcceptance("tenant-a", "idem-timeout", saas, 1);
  assert.equal(lost.ackLost, true);
  assert.equal(lost.businessTransactions, 1);
  const retry = runtime.retryAfterLostAck("tenant-a", "idem-timeout", saas, 1);
  assert.equal(retry.outcome, "RECONCILED");
  assert.equal(retry.businessTransactions, 1);
});

test("acceptance 7: tenant A cannot read tenant B secrets or payloads", () => {
  const runtime = new SapSandboxRuntime();
  runtime.putSecret("tenant-a", "sapCredential", "tenant-a-secret-value");
  runtime.deliver("tenant-a", "idem-a", saas, 1);
  assert.throws(() => runtime.readTenant("tenant-b", "tenant-a"), /TENANT_ISOLATION/);
  const own = runtime.readTenant("tenant-a", "tenant-a");
  assert.equal(own.secrets.sapCredential, "tenant-a-secret-value");
  assert.equal(own.payloadCount, 1);
});

test("acceptance 8: secrets are redacted from diagnostic output", () => {
  const runtime = new SapSandboxRuntime();
  const rendered = runtime.redact({
    salesOrderId: "50001234",
    sapCredential: "tenant-a-secret-value",
    nested: { apiKey: "another-secret", unit: "EA" },
  });
  assert.equal(rendered.includes("tenant-a-secret-value"), false);
  assert.equal(rendered.includes("another-secret"), false);
  assert.match(rendered, /\[REDACTED\]/);
  assert.match(rendered, /50001234/);
});

test("acceptance 9: unknown fields are quarantined and cannot auto-promote", () => {
  const runtime = new SapSandboxRuntime();
  const quarantined = runtime.quarantineUnknownField("tenant-a", { ...sap, SecretField: "do-not-drop" });
  assert.deepEqual(quarantined, { state: "QUARANTINED", autoPromoted: false });
  assert.deepEqual(runtime.promoteQuarantine("tenant-a", "unknown-field", false), { promoted: false });
  assert.throws(() => runtime.promoteQuarantine("tenant-a", "unknown-field", true), /HUMAN_PROMOTION_NOT_AUTHORIZED_IN_SANDBOX/);
});

test("acceptance receipt executes all ten cases without releasing or contacting external systems", () => {
  const receipt = runAcceptanceReceipt();
  assert.equal(receipt.externalSystemsContacted, false);
  assert.equal(receipt.persisted, false);
  assert.equal(receipt.releaseAuthorized, false);
  assert.deepEqual(receipt.cases.map(item => item.id), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
  assert.equal(receipt.cases.every(item => item.passed), true);
  assert.equal(JSON.stringify(receipt).includes("tenant-a-secret-value"), false);
});

test("acceptance 10: rollback restores the prior mapping and keeps audit history", () => {
  const runtime = new SapSandboxRuntime();
  runtime.publishMapping("tenant-a", 1, { SalesOrder: "salesOrderId" });
  runtime.publishMapping("tenant-a", 2, { SalesOrder: "salesOrderId", Extra: "customerPurchaseOrder" });
  const rolled = runtime.rollbackMapping("tenant-a");
  assert.equal(rolled.currentVersion, 1);
  assert.deepEqual(rolled.historyVersions, [1, 2]);
  assert.equal(rolled.auditLength, 3);
});
