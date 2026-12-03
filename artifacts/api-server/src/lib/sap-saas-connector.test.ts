import assert from "node:assert/strict";
import { test } from "node:test";
import { ConnectorPayloadError, mapSapToSaas, mapSaasToSap, runConnectorSandbox } from "./sap-saas-connector.js";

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
