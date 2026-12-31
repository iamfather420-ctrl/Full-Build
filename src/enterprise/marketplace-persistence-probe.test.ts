import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { neonConfig } from "@neondatabase/serverless";
import {
  MARKETPLACE_PERSISTENCE_PROBE_SQL,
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
      return response(mode === "present" ? "READY" : "MARKETPLACE_SCHEMA_MISSING");
    };
    resetMarketplaceLifecyclePersistenceProbe();

    const first = await Promise.all([
      marketplaceDurablePersistenceReady(),
      marketplaceDurablePersistenceReady(),
    ]);
    for (const result of first) {
      assert.equal(result.ready, false);
      assert.equal(result.diagnostic, "MARKETPLACE_DATABASE_QUERY_FAILED");
    }
    assert.equal(calls, 1);

    mode = "missing";
    assert.equal((await marketplaceDurablePersistenceReady()).ready, false);
    assert.equal(calls, 1);

    now += 30_001;
    assert.deepEqual(await marketplaceDurablePersistenceReady(), {
      backend: "postgres", ready: false,
      reason: "MARKETPLACE_PERSISTENCE_MIGRATION_PENDING",
      diagnostic: "MARKETPLACE_SCHEMA_MISSING",
    });
    assert.equal(calls, 2);

    mode = "present";
    now += 30_001;
    assert.deepEqual(await marketplaceDurablePersistenceReady(), {
      backend: "postgres", ready: true, reason: null, diagnostic: "READY",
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

function response(diagnostic: unknown): Response {
  return new Response(JSON.stringify({
    command: "SELECT",
    rowCount: 1,
    rows: [[diagnostic]],
    fields: [{ name: "diagnostic", dataTypeID: 25 }],
    rowAsArray: true,
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

test("security, permission, and unexpected probe results fail closed", async () => {
  const originalUrl = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  const originalFetch = neonConfig.fetchFunction;
  try {
    process.env.SOLVEX_ENTERPRISE_DATABASE_URL = "postgresql://test:test@database.invalid/test";
    for (const diagnostic of ["MARKETPLACE_SCHEMA_SECURITY_INVALID", "MARKETPLACE_RUNTIME_PERMISSION_DENIED", null, "unexpected"]) {
      resetMarketplaceLifecyclePersistenceProbe();
      neonConfig.fetchFunction = async () => response(diagnostic);
      assert.deepEqual(await marketplaceDurablePersistenceReady(), {
        backend: "postgres", ready: false,
        reason: "MARKETPLACE_PERSISTENCE_MIGRATION_PENDING",
        diagnostic: diagnostic === "MARKETPLACE_SCHEMA_SECURITY_INVALID" ||
          diagnostic === "MARKETPLACE_RUNTIME_PERMISSION_DENIED"
          ? diagnostic : "MARKETPLACE_DATABASE_QUERY_FAILED",
      });
    }
  } finally {
    resetMarketplaceLifecyclePersistenceProbe();
    neonConfig.fetchFunction = originalFetch;
    if (originalUrl === undefined) delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
    else process.env.SOLVEX_ENTERPRISE_DATABASE_URL = originalUrl;
  }
});

test("operator diagnostic uses the same read-only probe as the runtime", () => {
  const script = readFileSync(new URL("../../scripts/inspect_marketplace_persistence_readonly.sql", import.meta.url), "utf8");
  assert.ok(script.includes(MARKETPLACE_PERSISTENCE_PROBE_SQL));
  assert.match(script, /BEGIN TRANSACTION READ ONLY;/);
  assert.doesNotMatch(script, /\b(INSERT\s+INTO|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|CREATE\s+TABLE|TRUNCATE)\b/i);
});
