import {
  getUniversalOperatorCatalog,
  probeOperatorStatus,
  OPERATOR_IDS,
  type OperatorId,
  type UniversalOperatorCatalog,
  type OperatorStatusReport,
} from "./universal-operator-registry.js";

export interface OperatorCatalogHttpResult {
  status: 200;
  body: UniversalOperatorCatalog;
}

export interface OperatorStatusHttpResult {
  status: 200 | 404;
  body: OperatorStatusReport | { error: "UNKNOWN_OPERATOR"; id: string };
}

/**
 * Shared HTTP body builders for operator catalog endpoints.
 * Authorization (tenant binding) must be enforced by the caller route
 * before these helpers run. They never issue grants or start workers.
 */
export function buildOperatorCatalogResponse(
  env: NodeJS.ProcessEnv = process.env,
): OperatorCatalogHttpResult {
  return { status: 200, body: getUniversalOperatorCatalog(env) };
}

export function buildOperatorStatusResponse(
  id: string,
  env: NodeJS.ProcessEnv = process.env,
): OperatorStatusHttpResult {
  if (!(OPERATOR_IDS as readonly string[]).includes(id)) {
    return { status: 404, body: { error: "UNKNOWN_OPERATOR", id } };
  }
  return { status: 200, body: probeOperatorStatus(id as OperatorId, env) };
}

/** Suggested route paths for both .space and APK clients. */
export const OPERATOR_HTTP_PATHS = {
  catalog: "/v1/operators",
  one: "/v1/operators/:id",
} as const;
