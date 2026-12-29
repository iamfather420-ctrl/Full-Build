/** Probe Kinetic→guest-runner readiness without leaking secrets. */
export type GuestRunnerReadinessProbe = {
  verified: boolean;
  reason: string;
  /** Non-secret readiness codes from the runner, if returned. */
  missing: string[];
};

export async function probeGuestRunnerExecutionReadiness(
  fetchImpl: typeof fetch = fetch,
): Promise<GuestRunnerReadinessProbe> {
  if (process.env.SOLVEX_GUEST_EXECUTION_ENABLED !== "true") {
    return { verified: false, reason: "SOLVEX_GUEST_EXECUTION_ENABLED_NOT_TRUE", missing: [] };
  }
  const configuredUrl = process.env.SOLVEX_GUEST_RUNNER_URL?.trim() ?? "";
  if (!configuredUrl) {
    return { verified: false, reason: "SOLVEX_GUEST_RUNNER_URL_NOT_CONFIGURED", missing: [] };
  }
  let base: URL;
  try {
    base = new URL(configuredUrl);
  } catch {
    return { verified: false, reason: "SOLVEX_GUEST_RUNNER_URL_INVALID", missing: [] };
  }
  if (!["http:", "https:"].includes(base.protocol)) {
    return { verified: false, reason: "SOLVEX_GUEST_RUNNER_URL_SCHEME_UNSUPPORTED", missing: [] };
  }
  try {
    const response = await fetchImpl(new URL("/healthz", base), {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    const health = await response.json().catch(() => null) as Record<string, unknown> | null;
    const missing = Array.isArray(health?.missing)
      ? (health!.missing as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 32)
      : [];
    if (response.status !== 200) {
      return { verified: false, reason: `GUEST_RUNNER_HEALTHZ_HTTP_${response.status}`, missing };
    }
    if (health?.status !== "execution_verified") {
      return { verified: false, reason: "GUEST_RUNNER_STATUS_NOT_EXECUTION_VERIFIED", missing };
    }
    if (health.readiness !== "EXECUTION_VERIFIED") {
      return { verified: false, reason: "GUEST_RUNNER_READINESS_NOT_EXECUTION_VERIFIED", missing };
    }
    if (health.executionProbe !== "PASS") {
      return { verified: false, reason: "GUEST_RUNNER_EXECUTION_PROBE_NOT_PASS", missing };
    }
    if (missing.length > 0) {
      return { verified: false, reason: "GUEST_RUNNER_REPORTS_MISSING_CONFIG", missing };
    }
    return { verified: true, reason: "EXECUTION_VERIFIED", missing: [] };
  } catch {
    return { verified: false, reason: "GUEST_RUNNER_HEALTHZ_UNREACHABLE", missing: [] };
  }
}
