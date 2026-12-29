# SOLVEX Universal Operator System

Shared operator catalog for the `.space` terminal (`solvex-terminal-ui`) and the unified SOLVEX APK (`app-builder-workspace`).

**Authoritative backend:** `Full-Build`  
**Module:** `src/enterprise/universal-operator-registry.ts`

## Invariants

1. Capability ≠ Authority ≠ Authorization ≠ Execution.
2. One operator registry — no per-surface duplicates.
3. Surfaces may differ in UI; they must not differ in status semantics.
4. `physicalDeviceVerified` is always `false` until independent device evidence exists.
5. Never manufacture install/launch/marketplace evidence from route presence alone.

## Operators

| ID | Display | Max claim without evidence |
|----|---------|----------------------------|
| ios | iOS / iPadOS | ROUTE_AVAILABLE |
| android | Android | ROUTE_AVAILABLE |
| windows | Windows | ROUTE_AVAILABLE |
| macos | macOS | ROUTE_AVAILABLE |
| linux | Linux | ROUTE_AVAILABLE |
| web | Web | SOURCE_PACKAGE_ONLY |
| api | API / backend | ROUTE_AVAILABLE |
| containers | Containers | SOURCE_PACKAGE_ONLY |
| hardware_firmware | Hardware / firmware | SOURCE_PACKAGE_ONLY |

## Lifecycle statuses

`SOURCE_PACKAGE_ONLY` → `ROUTE_AVAILABLE` → `BUILD_DISPATCHED` → `BUILD_COMPLETED` → `ARTIFACT_VERIFIED` → `INSTALL_VERIFIED` → `LAUNCH_VERIFIED` → `PHYSICAL_DEVICE_VERIFIED` → `MARKETPLACE_ELIGIBLE`

Each step requires corresponding persisted evidence.

## iOS worker env

- `SOLVEX_IOS_BUILDER_IMAGE` (digest-pinned)
- `SOLVEX_IOS_DOCKER_HOST` (`tcp://`)
- `SOLVEX_IOS_DOCKER_TLS_VERIFY` (`1`)
- `SOLVEX_IOS_DOCKER_CERT_PATH`

## API shape (catalog)

```json
{
  "schema": "SOLVEX_UNIVERSAL_OPERATOR_CATALOG_V1",
  "operators": [ /* OperatorStatusReport */ ],
  "routeAvailableCount": 0,
  "workerConfiguredCount": 0,
  "unavailableCount": 0,
  "physicalDeviceVerifiedAny": false
}
```

## Surfaces

- `.space` and APK consume this catalog from Full-Build; they must not invent a second registry.
- Unsupported operators must surface real blockers (`WORKER_ENV_INCOMPLETE`, `NO_COMPILED_ARTIFACT_RECIPE`).
