import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { app } from "./kinetic-server";

const token = "kinetic-adapter-test-token-2026";
let server: ReturnType<typeof app.listen>;
let baseUrl = "";
const previousToken = process.env.SOLVEX_EXECUTION_TOKEN;

before(async () => {
  process.env.KINETIC_TEST_MODE = "true";
  process.env.SOLVEX_EXECUTION_TOKEN = token;
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("adapter test server did not bind");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (previousToken === undefined) delete process.env.SOLVEX_EXECUTION_TOKEN;
  else process.env.SOLVEX_EXECUTION_TOKEN = previousToken;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("executes the exact generated JIT artifact and rejects unauthenticated or mismatched requests", async () => {
  const input = {
    title: "Adapter test problem",
    description: "A real SOLVEX adapter test must keep execution separate from generation.",
    category: "operations",
    tenantId: "tenant:adapter-test",
  };
  const generatedResponse = await fetch(`${baseUrl}/kinetic/solve-node-free`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  assert.equal(generatedResponse.status, 200);
  const generated = await generatedResponse.json() as any;
  const source = String(generated.jitArtifact.source);
  const digest = String(generated.jitArtifact.sha256);
  assert.equal(createHash("sha256").update(source).digest("hex"), digest);
  const record = Object.fromEntries(["observation", "constraint", "decision", "evidenceReference", "outcomeMeasure"].map((key) => [key, "present"]));

  const unauthenticated = await fetch(`${baseUrl}/kinetic/jit/execute`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ source, expectedSha256: digest, record }),
  });
  assert.equal(unauthenticated.status, 401);

  const mismatched = await fetch(`${baseUrl}/kinetic/jit/execute`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ source, expectedSha256: "0".repeat(64), record }),
  });
  assert.equal(mismatched.status, 409);

  const executed = await fetch(`${baseUrl}/kinetic/jit/execute`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ source, expectedSha256: digest, record }),
  });
  assert.equal(executed.status, 200);
  const result = await executed.json() as any;
  assert.equal(result.state, "JIT_EXECUTION_COMPLETE");
  assert.equal(result.artifactSha256, digest);
  assert.deepEqual(result.result, { ok: true, missing: [] });
  assert.equal(result.productionAuthorized, false);
});
