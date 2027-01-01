import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { assessMesh, auditRecord, decideNodeIssuance, heartbeatPayload, inboxPayload, messagePayload, nodeNumbersForPack, nodesShareCompanySolution, parseNodesAllowed, signNodePayload, verifyNodeSignature } from "./business-node-mesh";

test("variable node entitlements are issued only for verified purchases", () => {
  assert.deepEqual(decideNodeIssuance(null), { issue: false, reason: "SOFTWARE_PURCHASE_ENTITLEMENT_NOT_FOUND", nodes: 0 });
  assert.equal(decideNodeIssuance({ status: "PENDING", nodesAllowed: 5, alreadyIssued: false }).issue, false);
  assert.deepEqual(decideNodeIssuance({ status: "VERIFIED", nodesAllowed: 1, alreadyIssued: false }), { issue: true, reason: "VERIFIED_PURCHASE_ENTITLEMENT", nodes: 1 });
  assert.deepEqual(decideNodeIssuance({ status: "VERIFIED", nodesAllowed: 37, alreadyIssued: false }), { issue: true, reason: "VERIFIED_PURCHASE_ENTITLEMENT", nodes: 37 });
  assert.deepEqual(decideNodeIssuance({ status: "VERIFIED", nodesAllowed: 999999, alreadyIssued: false }), { issue: true, reason: "VERIFIED_PURCHASE_ENTITLEMENT", nodes: 999999 });
  assert.equal(decideNodeIssuance({ status: "VERIFIED", nodesAllowed: 0, alreadyIssued: false }).issue, false);
  assert.equal(decideNodeIssuance({ status: "VERIFIED", nodesAllowed: 1000000, alreadyIssued: false }).issue, false);
  assert.equal(decideNodeIssuance({ status: "VERIFIED", nodesAllowed: 5, alreadyIssued: true }).reason, "NODE_PACK_ALREADY_ISSUED");
});

test("business nodes cannot cross company or solution license boundaries", () => {
  const companyA = { company_name: "Acme Corporation", solution_id: "SOL-001" };
  assert.equal(nodesShareCompanySolution(companyA, { company_name: "Acme Corporation", solution_id: "SOL-001" }), true);
  assert.equal(nodesShareCompanySolution(companyA, { company_name: "Acme Corporation", solution_id: "SOL-002" }), false);
  assert.equal(nodesShareCompanySolution(companyA, { company_name: "Other Company", solution_id: "SOL-001" }), false);
  assert.equal(nodesShareCompanySolution(companyA, { company_name: null, solution_id: "SOL-001" }), false);
  assert.equal(nodesShareCompanySolution(
    { company_name: null, solution_id: null },
    { company_name: null, solution_id: null },
  ), true);
  assert.equal(nodesShareCompanySolution(
    { company_name: null, solution_id: null },
    companyA,
  ), false);
});

test("node heartbeats verify with the device key and fail when changed", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const payload = heartbeatPayload("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "11111111-1111-4111-8111-111111111111", "2026-12-04T20:00:00.000Z");
  const signature = signNodePayload(privateKey.export({ type: "pkcs8", format: "pem" }).toString(), payload);
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  assert.equal(verifyNodeSignature(publicPem, payload, signature), true);
  assert.equal(verifyNodeSignature(publicPem, payload + "x", signature), false);
});


test("node inbox requests and node messages are signed to one tenant and device route", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const tenant = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const issuedAt = "2026-12-04T20:00:00.000Z";
  const inbox = inboxPayload(tenant, "11111111-1111-4111-8111-111111111111", issuedAt);
  const inboxSignature = signNodePayload(privatePem, inbox);
  assert.equal(verifyNodeSignature(publicPem, inbox, inboxSignature), true);
  assert.equal(verifyNodeSignature(publicPem, inboxPayload("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "11111111-1111-4111-8111-111111111111", issuedAt), inboxSignature), false);
  const messageId = "22222222-2222-4222-8222-222222222222";
  const message = messagePayload(tenant, messageId, issuedAt, 1, 2, "signed mesh test");
  const messageSignature = signNodePayload(privatePem, message);
  assert.equal(verifyNodeSignature(publicPem, message, messageSignature), true);
  assert.equal(verifyNodeSignature(publicPem, messagePayload(tenant, messageId, issuedAt, 1, 3, "signed mesh test"), messageSignature), false);
  assert.equal(verifyNodeSignature(publicPem, messagePayload(tenant, "33333333-3333-4333-8333-333333333333", issuedAt, 1, 2, "signed mesh test"), messageSignature), false);
});

test("mesh readiness follows the purchased node count and requires fresh nodes", () => {
  const now = Date.parse("2026-12-04T20:00:30.000Z");
  const fresh = "2026-12-04T20:00:20.000Z";
  assert.equal(assessMesh([{ node_number: 1, state: "AVAILABLE", last_seen_at: null }], now, 0).state, "CONTROL_NODE_NOT_ACTIVE");
  assert.equal(assessMesh([{ node_number: 1, state: "ACTIVE", last_seen_at: fresh }], now, 0).state, "MESH_INCOMPLETE");
  const fourNodes = [1,2,3,4].map(node_number => ({ node_number, state: "ACTIVE", last_seen_at: fresh }));
  assert.equal(assessMesh(fourNodes, now, 3).state, "MESH_INCOMPLETE");
  const ready = assessMesh([1,2,3,4,5].map(node_number => ({ node_number, state: "ACTIVE", last_seen_at: fresh })), now, 4, 5);
  assert.equal(ready.state, "CONTROL_READY");
  assert.equal(ready.meshExecuted, false);
  assert.equal(assessMesh([{ node_number: 1, state: "ACTIVE", last_seen_at: fresh }], now, 0, 1).state, "CONTROL_READY");
  assert.equal(assessMesh([1,2,3].map(node_number => ({ node_number, state: "ACTIVE", last_seen_at: fresh })), now, 2, 3).state, "CONTROL_READY");
  const offsetLicense = [6, 7, 8].map(node_number => ({ node_number, state: "ACTIVE", last_seen_at: fresh }));
  const offsetReady = assessMesh(offsetLicense, now, 2, 3, 6);
  assert.equal(offsetReady.state, "CONTROL_READY");
  assert.equal(offsetReady.controlNode, 6);
  assert.equal(assessMesh(offsetLicense.slice(0, 2), now, 1, 3, 6).state, "MESH_INCOMPLETE");
  assert.equal(assessMesh(offsetLicense, now + 120_000, 2, 3, 6).state, "HEARTBEATS_STALE");
  assert.equal(assessMesh([1,2].map(node_number => ({ node_number, state: "ACTIVE", last_seen_at: fresh })), now, 1, 3).state, "MESH_INCOMPLETE");
  const first = auditRecord(null, "NODE_MESSAGE_ACCEPTED", { from: 1, to: 2 });
  const second = auditRecord(first.recordSha256, "NODE_MESSAGE_ACCEPTED", { from: 2, to: 1 });
  assert.equal(second.previousSha256, first.recordSha256);
  assert.notEqual(second.recordSha256, first.recordSha256);
});

test("node entitlement parser accepts digit strings and rejects malformed or out-of-range values", () => {
  assert.equal(parseNodesAllowed("1"), 1);
  assert.equal(parseNodesAllowed("37"), 37);
  assert.equal(parseNodesAllowed(" 999999 "), 999999);
  assert.equal(parseNodesAllowed(37), 37);
  for (const invalid of ["", "0", "1000000", "-1", "1.5", "1e2", "abc", "12\\\\d", null, undefined, true, 1.5, 1000000]) {
    assert.equal(Number.isNaN(parseNodesAllowed(invalid)), true, String(invalid));
  }
});

test("node pack issuance returns its exact committed contiguous range", () => {
  assert.deepEqual(nodeNumbersForPack(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(nodeNumbersForPack(73, 3), [73, 74, 75]);
  assert.deepEqual(nodeNumbersForPack(999999, 1), [999999]);
  for (const [first, count] of [[0, 1], [1, 0], [999999, 2], [1.5, 2], [1, 1.5], [1, 1000000]]) {
    assert.throws(() => nodeNumbersForPack(first, count), /NODE_ENTITLEMENT_ISSUANCE_RANGE_INVALID/);
  }
});
