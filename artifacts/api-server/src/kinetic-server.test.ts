import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { app } from "./kinetic-server";

let server: ReturnType<typeof app.listen>;
let baseUrl: string;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port.");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("health endpoint reports the standalone Kinetic service", async () => {
  const response = await fetch(`${baseUrl}/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    service: "solvex-kinetic",
    paymentsEnabled: false,
  });
});

test("readiness does not claim disconnected proof or evidence engines", async () => {
  const response = await fetch(`${baseUrl}/readyz`);
  const body = await response.json() as Record<string, unknown>;
  assert.equal(response.status, 200);
  assert.equal(body.synthesis, "available");
  assert.equal(body.independentEvidence, "not_connected");
  assert.equal(body.formalProof, "not_connected");
  assert.equal(body.externalModelProviders, "disabled");
});

test("Kinetic rejects incomplete problem intake", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Late deliveries" }),
  });
  assert.equal(response.status, 400);
});

test("Kinetic returns an explicitly unverified synthesis for a real problem", async () => {
  const response = await fetch(`${baseUrl}/kinetic/solve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Enterprise supplier lead-time volatility",
      description: "A manufacturer receives inconsistent supplier lead times, causing excess safety stock and production rescheduling. Propose an operational response that reduces uncertainty without assuming new data or guaranteed savings.",
      category: "operations",
    }),
  });
  const body = await response.json() as Record<string, any>;
  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.status, "SYNTHESIS_ONLY");
  assert.equal(body.verification?.status, "NOT_VERIFIED");
  assert.equal(body.verification?.evidenceChecked, false);
  assert.ok(body.solution);
});
