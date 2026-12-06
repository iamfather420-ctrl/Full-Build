import assert from "node:assert/strict";
import test from "node:test";
import { previewUniversalConnector, UniversalConnectorError } from "./universal-system-connector.js";

const sourceSchema = {
  type: "object",
  required: ["orderId", "buyer"],
  properties: { orderId: { type: "string" }, buyer: { type: "object" }, amount: { type: "number" } },
};
const targetSchema = {
  type: "object",
  required: ["externalId", "customer.name"],
  properties: { externalId: { type: "string" }, customer: { type: "object" } },
};

test("maps arbitrary named source and target systems using customer-supplied schemas", () => {
  const result = previewUniversalConnector({
    tenantId: "tenant-a",
    connectorId: "orders-v1",
    sourceSystem: "customer-order-api",
    targetSystem: "vendor-fulfillment-api",
    sourceSchema,
    targetSchema: { type: "object", required: ["externalId", "customer"], properties: { externalId: { type: "string" }, customer: { type: "object" } } },
    mapping: [
      { from: "orderId", to: "externalId", required: true },
      { from: "buyer", to: "customer", required: true },
      { from: "amount", to: "order.total" },
    ],
    payload: { orderId: "O-17", buyer: { name: "Example Buyer" }, amount: 12.5 },
    idempotencyKey: "O-17-v1",
    credentialRef: "vault://tenant-a/orders",
  });
  assert.equal(result.state, "MAPPED_PREVIEW_ONLY");
  assert.equal(result.mappedPayload.externalId, "O-17");
  assert.deepEqual(result.mappedPayload.customer, { name: "Example Buyer" });
  assert.equal(result.externalSystemsContacted, false);
  assert.equal(result.productionWriteAuthorized, false);
});

test("fails closed when required source fields or schema types do not match", () => {
  assert.throws(() => previewUniversalConnector({
    tenantId: "tenant-a", connectorId: "c1", sourceSystem: "A", targetSystem: "B",
    sourceSchema, targetSchema: { type: "object", properties: {} },
    mapping: [{ from: "missing", to: "out", required: true }],
    payload: { orderId: "O-1", buyer: {} }, idempotencyKey: "k1",
  }), UniversalConnectorError);
});

test("rejects prototype-pollution mapping paths", () => {
  assert.throws(() => previewUniversalConnector({
    tenantId: "tenant-a", connectorId: "c1", sourceSystem: "A", targetSystem: "B",
    sourceSchema, targetSchema: { type: "object", properties: {} },
    mapping: [{ from: "orderId", to: "__proto__.polluted" }],
    payload: { orderId: "O-1", buyer: {} }, idempotencyKey: "k1",
  }), /unsafe path/);
});
