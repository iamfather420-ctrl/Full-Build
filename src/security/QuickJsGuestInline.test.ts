import assert from "node:assert/strict";
import test from "node:test";
import { executeQuickJsGuestInline } from "./QuickJsGuestInline.js";

test("runs a synchronous guest function with JSON input/output", async () => {
  const result = await executeQuickJsGuestInline("return { total: input.a + input.b };", { a: 20, b: 22 });
  assert.equal(result.passed, true, result.error);
  assert.deepEqual(result.result, { total: 42 });
});

test("does not expose Node or browser host capabilities", async () => {
  const result = await executeQuickJsGuestInline(
    "return { process: typeof process, require: typeof require, fetch: typeof fetch, document: typeof document };",
    {},
  );
  assert.equal(result.passed, true, result.error);
  assert.deepEqual(result.result, { process: "undefined", require: "undefined", fetch: "undefined", document: "undefined" });
});

test("rejects module imports and asynchronous artifacts", async () => {
  const imported = await executeQuickJsGuestInline('import fs from "node:fs"; return fs;', {});
  const asynchronous = await executeQuickJsGuestInline("return (async () => 42)();", {});
  assert.equal(imported.passed, false);
  assert.equal(asynchronous.passed, false);
  assert.match(asynchronous.error ?? "", /Async artifacts are not supported/);
});

test("interrupts infinite loops within the configured deadline", async () => {
  const result = await executeQuickJsGuestInline("while (true) {}", {}, { timeoutMs: 100 });
  assert.equal(result.passed, false);
  assert.ok(result.durationMs < 1500);
});

test("enforces heap, stack, input, and output limits", async () => {
  const heap = await executeQuickJsGuestInline("const a=[]; while (true) a.push({});", {}, { memoryBytes: 4 * 1024 * 1024 });
  const stack = await executeQuickJsGuestInline("function r(){return r()} return r();", {}, { stackBytes: 32 * 1024 });
  const output = await executeQuickJsGuestInline('return {x:"x".repeat(40000)};', {});
  assert.equal(heap.passed, false);
  assert.equal(stack.passed, false);
  assert.equal(output.passed, false);
  await assert.rejects(executeQuickJsGuestInline("return input;", { x: "x".repeat(70_000) }), /64 KiB/);
});
