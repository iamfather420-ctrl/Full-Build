# QuickJS WASM guest-preview prototype

Status: prototype only; not wired into the production guest-runner dispatch path.

## Artifact contract

A guest artifact is a UTF-8 JavaScript function body. The runtime wraps it as a synchronous function receiving one JSON object named `input`. It must return a JSON-serializable value. It is not an ES module: imports, exports, dynamic imports, host callbacks, and asynchronous results are not supported.

## Scope

Each invocation creates a fresh QuickJS context in WebAssembly. No Node.js or browser globals, filesystem, network, timers, process handles, or host callbacks are installed. The runtime applies:
- 1 MiB maximum source;
- 64 KiB maximum JSON test input;
- 32 KiB maximum JSON result;
- 4–64 MiB QuickJS heap limit (default 32 MiB);
- 32 KiB–1 MiB stack limit (default 256 KiB);
- 50–3,000 ms interpreter interrupt deadline (default 1,500 ms).

The implementation uses the documented `QuickJSWASMModule.evalCode` options for memory, stack, and interruption. See https://github.com/justjake/quickjs-emscripten/blob/main/doc/quickjs-emscripten-core/interfaces/ModuleEvalOptions.md.

## Important limitations

This is not yet a production sandbox or independent verification environment. The WASM interpreter currently runs inside the runner's Node process. The interrupt handler is the in-engine CPU bound; there is not yet an independently enforced parent-process wall-clock kill boundary. A follow-up must isolate each invocation in a disposable worker process or worker thread, test memory accounting under adversarial inputs, and validate the exact package/runtime build.

The current guest runner still requires the existing dedicated remote Docker Engine and must not be switched to QuickJS merely by setting an environment variable. No production dispatch path invokes this prototype.

Before production activation:
1. Run the locked dependency install and dedicated QuickJS tests.
2. Add process-level isolation and concurrency/back-pressure controls.
3. Integrate QuickJS into signed dispatch while preserving tenant RLS, one-time nonce, private artifact digest verification, and the no-side-effects policy.
4. Add explicit runtime-policy digest and artifact-format versioning to dispatch claims.
5. Run adversarial tests for memory exhaustion, stack exhaustion, infinite loops, output abuse, syntax/import escape attempts, and cross-session isolation.
6. Keep guest execution, marketplace promotion, payments, and release authorization disabled until end-to-end tests pass.
