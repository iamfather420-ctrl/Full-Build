import assert from "node:assert/strict";
import test from "node:test";
import { neonConfig } from "@neondatabase/serverless";
import {
  marketplaceDurablePersistenceReady,
  resetMarketplaceLifecyclePersistenceProbe,
} from "./marketplace-lifecycle-persistence.js";

test("marketplace persistence retries unavailable probes and remains closed until storage exists", async () => {
  const originalUrl = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  const originalFetch = neonConfig.fetchFunction;
  const originalNow = Date.now;
  let now = originalNow();
  let calls = 0;
  let mode: "error" | "missing" | "present" = "error";
  try {
    process.env.SOLVEX_ENTERPRISE_DATABASE_URL = "postgresql://test:test@database.invalid/test";
    Date.now = () => now;
    neonConfig.fetchFunction = async () => {
      calls += 1;
      if (mode === "error") return new Response(JSON.stringify({ message: "temporary failure" }), {
        status: 400, headers: { "Content-Type": "application/json" },
      });
      return new Response(JSON.stringify({
        command: "SELECT",
        rowCount: 1,
        rows: [[mode === "present" ? "solvex_enterprise.marketplace_canonical_products" : null]],
        fields: [{ name: "products", dataTypeID: 2205 }],
        rowAsArray: true,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    resetMarketplaceLifecyclePersistenceProbe();

    const first = await Promise.all([
      marketplaceDurablePersistenceReady(),
      marketplaceDurablePersistenceReady(),
    ]);
    for (const result of first) assert.equal(result.ready, false);
    assert.equal(calls, 1);

    mode = "missing";
    assert.equal((await marketplaceDurablePersistenceReady()).ready, false);
    assert.equal(calls, 1);

    now += 30_001;
    assert.equal((await marketplaceDurablePersistenceReady()).ready, false);
    assert.equal(calls, 2);

    mode = "present";
    now += 30_001;
    assert.deepEqual(await marketplaceDurablePersistenceReady(), {
      backend: "postgres", ready: true, reason: null,
    });
    assert.equal(calls, 3);
    assert.equal((await marketplaceDurablePersistenceReady()).ready, true);
    assert.equal(calls, 3);
  } finally {
    resetMarketplaceLifecyclePersistenceProbe();
    Date.now = originalNow;
    neonConfig.fetchFunction = originalFetch;
    if (originalUrl === undefined) delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
    else process.env.SOLVEX_ENTERPRISE_DATABASE_URL = originalUrl;
  }
});
