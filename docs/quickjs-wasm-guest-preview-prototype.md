# QuickJS WASM guest-preview prototype

Status: prototype only; not wired into the production guest-runner dispatch path.

## Scope

This prototype evaluates a signed/authorized artifact's JavaScript default export in a fresh QuickJS context compiled to WebAssembly. It does not invoke Node.js, spawn a process, expose filesystem/network APIs, or install host callbacks. The module loader accepts only the exact synthetic module name `solvex:guest-artifact`; imports from the guest artifact are rejected.

The prototype enforces:
- 1 MiB maximum source;
- 64 KiB maximum JSON test input;
- 32 KiB maximum JSON result;
- 4–64 MiB QuickJS heap limit (default 32 MiB);
- 32 KiB–1 MiB stack limit (default 256 KiB);
- 50–3,000 ms interpreter interrupt deadline (default 1,500 ms);
- synchronous default-export function contract only.

## Important limitations

This is not yet a production sandbox or independent verification environment. The current implementation runs the WASM interpreter inside the runner's Node process. A follow-up must isolate each invocation in a disposable worker process or worker thread with a hard wall-clock termination boundary, test memory accounting under adversarial inputs, and validate the exact package/runtime build. The current guest runner still requires the existing dedicated remote Docker Engine and must not be switched to QuickJS merely by setting an environment variable.

Before production activation:
1. Generate and commit the updated Bun lockfile and run all guest-runner CI.
2. Add process-level isolation and concurrency/back-pressure controls.
3. Integrate QuickJS into the signed dispatch flow while preserving tenant RLS, one-time nonce, private artifact digest verification, and the no-side-effects policy.
4. Add explicit runtime-policy digest and artifact-format versioning to dispatch claims.
5. Run adversarial tests for memory exhaustion, stack exhaustion, infinite loops, output abuse, import escape attempts, and cross-session isolation.
6. Keep guest execution, marketplace promotion, payments, and release authorization disabled until end-to-end tests pass.

The QuickJS project's documented runtime controls include memory limits, stack limits, and interrupt handlers. Its default environment exposes no host functionality unless the application deliberately installs host callbacks. See the upstream API documentation: https://github.com/justjake/quickjs-emscripten
