import assert from "node:assert/strict";
import test from "node:test";
import { executeQuickJsGuestArtifact } from "./QuickJsGuestSandbox.js";

test("executes a pure synchronous function body with bounded JSON input/output", async () => {
  const result = await executeQuickJsGuestArtifact(
    "return { total: input.left + input.right };",
    { left: 19, right: 23 },
  );
  assert.equal(result.passed, true, result.error);
  assert.deepEqual(result.result, { total: 42 });
  assert.equal(result.runtime, "QUICKJS_WASM_NO_HOST_CAPABILITIES_WORKER_THREAD");
});

test("does not expose Node or browser host capabilities", async () => {
  const result = await executeQuickJsGuestArtifact(
    "return { process: typeof process, require: typeof require, fetch: typeof fetch, document: typeof document, globalThisProcess: typeof globalThis.process };",
    {},
  );
  assert.equal(result.passed, true, result.error);
  assert.deepEqual(result.result, {
    process: "undefined",
    require: "undefined",
    fetch: "undefined",
    document: "undefined",
    globalThisProcess: "undefined",
  });
});

test("rejects module syntax rather than loading guest-controlled imports", async () => {
  const result = await executeQuickJsGuestArtifact('import fs from "node:fs"; return fs;', {});
  assert.equal(result.passed, false);
});

test("interrupts infinite loops within the bounded execution window", async () => {
  const result = await executeQuickJsGuestArtifact("while (true) {}", {}, { timeoutMs: 100 });
  assert.equal(result.passed, false);
  assert.ok(result.durationMs < 1500);
});

test("rejects asynchronous artifacts until async job pumping is explicitly implemented", async () => {
  const result = await executeQuickJsGuestArtifact("return (async () => 42)();", {});
  assert.equal(result.passed, false);
  assert.match(result.error ?? "", /Async artifacts are not supported/);
});

test("rejects oversized input before entering the interpreter", async () => {
  await assert.rejects(
    executeQuickJsGuestArtifact("return input;", { value: "x".repeat(70_000) }),
    /Guest test input exceeds 64 KiB/,
  );
});


test("enforces the QuickJS heap limit", async () => {
  const result = await executeQuickJsGuestArtifact(
    "const values = []; while (true) values.push({ value: values.length });",
    {},
    { memoryBytes: 4 * 1024 * 1024, timeoutMs: 1500 },
  );
  assert.equal(result.passed, false);
  assert.ok(result.error);
});

test("enforces the QuickJS stack limit", async () => {
  const result = await executeQuickJsGuestArtifact(
    "function recurse() { return recurse(); } return recurse();",
    {},
    { stackBytes: 32 * 1024 },
  );
  assert.equal(result.passed, false);
});

test("rejects oversized guest output", async () => {
  const result = await executeQuickJsGuestArtifact(
    'return { value: "x".repeat(40_000) };',
    {},
  );
  assert.equal(result.passed, false);
  assert.match(result.error ?? "", /output limit/);
});

test("caps concurrent guest workers per process", async () => {
  const first = executeQuickJsGuestArtifact("while (true) {}", {}, { timeoutMs: 500 });
  const second = executeQuickJsGuestArtifact("while (true) {}", {}, { timeoutMs: 500 });
  const third = await executeQuickJsGuestArtifact("return 3;", {});
  assert.equal(third.passed, false);
  assert.match(third.error ?? "", /capacity is busy/);
  await Promise.all([first, second]);
});
