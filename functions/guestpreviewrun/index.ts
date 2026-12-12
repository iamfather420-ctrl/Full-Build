import { getQuickJS } from "quickjs-emscripten";

const handler = {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/healthz") {
      return Response.json({ state: "NOT_FOUND" }, { status: 404, headers: { "cache-control": "no-store" } });
    }
    try {
      const quickJs = await getQuickJS();
      const deadline = Date.now() + 500;
      const result = quickJs.evalCode("40 + 2", {
        memoryLimitBytes: 4 * 1024 * 1024,
        maxStackSizeBytes: 32 * 1024,
        shouldInterrupt: () => Date.now() >= deadline,
      });
      if (result !== 42) throw new Error("QuickJS WASM self-test returned an unexpected value.");
      return Response.json({
        status: "ok",
        service: "solvex-guest-preview-runtime",
        runtime: "nodejs24",
        quickjsWasm: "ready",
        executionEnabled: false,
      }, { status: 200, headers: { "cache-control": "no-store" } });
    } catch {
      return Response.json({
        status: "not_ready",
        service: "solvex-guest-preview-runtime",
        quickjsWasm: "failed",
        executionEnabled: false,
      }, { status: 503, headers: { "cache-control": "no-store" } });
    }
  },
};

export default handler;
