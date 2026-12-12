import { describe, expect, it } from "vitest";
import { executeQuickJsGuestArtifact } from "./QuickJsGuestSandbox";

describe("QuickJS guest sandbox", () => {
  it("executes a pure synchronous function body with bounded JSON input/output", async () => {
    const result = await executeQuickJsGuestArtifact(
      "return { total: input.left + input.right };",
      { left: 19, right: 23 },
    );
    expect(result.passed).toBe(true);
    expect(result.result).toEqual({ total: 42 });
    expect(result.runtime).toBe("QUICKJS_WASM_NO_HOST_CAPABILITIES");
  });

  it("does not expose Node or browser host capabilities", async () => {
    const result = await executeQuickJsGuestArtifact(
      "return { process: typeof process, require: typeof require, fetch: typeof fetch, document: typeof document, globalThisProcess: typeof globalThis.process };",
      {},
    );
    expect(result.passed).toBe(true);
    expect(result.result).toEqual({
      process: "undefined",
      require: "undefined",
      fetch: "undefined",
      document: "undefined",
      globalThisProcess: "undefined",
    });
  });

  it("rejects module syntax rather than loading guest-controlled imports", async () => {
    const result = await executeQuickJsGuestArtifact(
      'import fs from "node:fs"; return fs;',
      {},
    );
    expect(result.passed).toBe(false);
  });

  it("interrupts infinite loops within the bounded execution window", async () => {
    const result = await executeQuickJsGuestArtifact(
      "while (true) {}",
      {},
      { timeoutMs: 100 },
    );
    expect(result.passed).toBe(false);
    expect(result.durationMs).toBeLessThan(1500);
  });

  it("rejects asynchronous artifacts until async job pumping is explicitly implemented", async () => {
    const result = await executeQuickJsGuestArtifact(
      "return (async () => 42)();",
      {},
    );
    expect(result.passed).toBe(false);
    expect(result.error).toContain("Async artifacts are not supported");
  });

  it("rejects oversized input before entering the interpreter", async () => {
    await expect(executeQuickJsGuestArtifact("return input;", { value: "x".repeat(70_000) }))
      .rejects.toThrow("Guest test input exceeds 64 KiB");
  });
});
