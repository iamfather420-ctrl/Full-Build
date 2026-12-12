# QuickJS WASM guest-preview prototype

Status: prototype only; not wired into the production guest-runner dispatch path.

## Artifact contract

A guest artifact is a UTF-8 JavaScript function body. The runtime wraps it as a synchronous function receiving one JSON object named `input`. It must return a JSON-serializable value. It is not an ES module: imports, exports, dynamic imports, host callbacks, and asynchronous results are not supported.

## Execution boundary

Each invocation runs in a fresh QuickJS WebAssembly context inside a disposable Node worker thread. The parent runner applies a wall-clock deadline and terminates the worker when the deadline is exceeded or a result is received. Worker concurrency is capped at two per Node process. Node worker resource limits are set to 96 MiB old generation, 32 MiB young generation, and a 2 MiB stack; QuickJS separately enforces its own heap and stack limits.

No Node.js or browser globals, filesystem, network, timers, process handles, or host callbacks are installed in the QuickJS guest context. Guest source is passed as worker data, never interpolated into the worker bootstrap source.

## Runtime limits

- 1 MiB maximum source;
- 64 KiB maximum JSON test input;
- 32 KiB maximum JSON result;
- 4–64 MiB QuickJS heap limit (default 32 MiB);
- 32 KiB–1 MiB QuickJS stack limit (default 256 KiB);
- 50–3,000 ms interpreter interrupt deadline (default 1,500 ms);
- parent wall-clock termination at the selected interpreter deadline plus 250 ms;
- at most two active guest workers per Node process; additional requests fail closed with a capacity response.

The implementation uses the documented `QuickJSWASMModule.evalCode` options for memory, stack, and interruption. See https://github.com/justjake/quickjs-emscripten/blob/main/doc/quickjs-emscripten-core/interfaces/ModuleEvalOptions.md.

## Validation

- Bun 1.4.5 frozen-lockfile install passed.
- Dedicated QuickJS security/adversarial tests passed (10/10), including heap, stack, output-size, and per-process concurrency limits.
- Repository TypeScript check passed.
- Explicit QuickJS module typecheck passed.
- Worker-thread test suite passed after adding disposable worker execution.

## Important limitations

This is not an OS/container boundary and is not an independent verification environment. Worker threads share the parent process and do not provide the same kernel isolation as a dedicated process/container. Node worker resource limits do not necessarily account for all WebAssembly/external memory; QuickJS's own heap cap remains a separate control. The two-worker limit is per Node process, not globally coordinated across replicas. The current guest runner still requires the existing dedicated remote Docker Engine and must not be switched to QuickJS merely by setting an environment variable. No production dispatch path invokes this prototype.

Before production activation:
1. Add globally coordinated concurrency/back-pressure and an outer process/container memory boundary.
2. Integrate only a separately versioned QuickJS-compatible artifact format into signed dispatch while preserving tenant RLS, one-time nonce, private artifact digest verification, and the no-side-effects policy.
3. Bind the exact runtime policy digest and artifact format version to each signed dispatch.
4. Run adversarial tests for memory exhaustion, stack exhaustion, infinite loops, output abuse, syntax/import escape attempts, and cross-session isolation.
5. Verify guest JWT issuance, catalog-to-artifact approval binding, session expiry/cleanup, and end-to-end guest receipts.
6. Keep guest execution, marketplace promotion, payments, and release authorization disabled until all end-to-end checks pass.
