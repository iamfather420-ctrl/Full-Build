import { describe, expect, it } from "vitest";
import { executeQuickJsGuestArtifact } from "./QuickJsGuestSandbox";

describe("QuickJS guest sandbox", () => {
  it("executes a pure default-export function with bounded JSON input/output", async () => {
    const result = await executeQuickJsGuestArtifact(
      "export default (input) => ({ total: input.left + input.right });",
      { left: 19, right: 23 },
    );
    expect(result.passed).toBe(true);
    expect(result.result).toEqual({ total: 42 });
    expect(result.runtime).toBe("QUICKJS_WASM_NO_HOST_CAPABILITIES");
  });

  it("does not expose Node or browser host capabilities", async () => {
    const result = await executeQuickJsGuestArtifact(
      "export default () => ({ process: typeof process, require: typeof require, fetch: typeof fetch, document: typeof document });",
      {},
    );
    expect(result.passed).toBe(true);
    expect(result.result).toEqual({
      process: "undefined",
      require: "undefined",
      fetch: "undefined",
      document: "undefined",
    });
  });

  it("rejects imports other than the one signed artifact module", async () => {
    const result = await executeQuickJsGuestArtifact(
      'import fs from "node:fs"; export default () => fs;',
      {},
    );
    expect(result.passed).toBe(false);
    expect(result.error).toContain("Guest module imports are disabled");
  });

  it("interrupts infinite loops within the bounded execution window", async () => {
    const result = await executeQuickJsGuestArtifact(
      "export default () => { while (true) {} };",
      {},
      { timeoutMs: 100 },
    );
    expect(result.passed).toBe(false);
    expect(result.durationMs).toBeLessThan(1500);
  });

  it("rejects asynchronous artifacts until async job pumping is explicitly implemented", async () => {
    const result = await executeQuickJsGuestArtifact(
      "export default async () => 42;",
      {},
    );
    expect(result.passed).toBe(false);
    expect(result.error).toContain("Async artifacts are not supported");
  });
});
