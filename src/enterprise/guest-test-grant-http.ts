/**
 * HTTP-layer guest-test-grant helpers.
 * Surfaces structured readiness diagnostics without weakening fail-closed grant rules.
 */
import { probeGuestRunnerExecutionReadiness } from "./guest-runner-readiness.js";

export type GuestTestGrantHttpResult =
  | { status: 201; body: Record<string, unknown> }
  | { status: 409; body: { state: string; reason: string } }
  | { status: 503; body: { state: string; reason: string } };

/**
 * Issue a customer guest test grant only after readiness is verified.
 * Returns HTTP-shaped results; does not start execution or invent tokens on failure.
 */
export async function issueCustomerGuestTestGrantHttp(
  principal: { tenantId: string; userId: string },
  jobId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GuestTestGrantHttpResult> {
  const probe = await probeGuestRunnerExecutionReadiness(fetchImpl);
  if (!probe.verified) {
    const missing = probe.missing.length ? `; missing=${probe.missing.join(",")}` : "";
    return {
      status: 503,
      body: {
        state: "CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE",
        reason: `Guest runner is not EXECUTION_VERIFIED (${probe.reason})${missing}; no customer test grant will be issued.`,
      },
    };
  }
  // Dynamic import keeps readiness-only unit tests free of solution-jobs dependencies.
  const {
    createEnterpriseCustomerGuestTestGrant,
    EnterpriseSolutionJobConflict,
    EnterpriseSolutionJobUnavailable,
  } = await import("./solution-jobs.js");
  try {
    const grant = await createEnterpriseCustomerGuestTestGrant(principal, jobId);
    return { status: 201, body: grant as Record<string, unknown> };
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      return {
        status: 409,
        body: { state: "CUSTOMER_GUEST_TEST_GRANT_BLOCKED", reason: error.message },
      };
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      return {
        status: 503,
        body: { state: "CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE", reason: error.message },
      };
    }
    return {
      status: 503,
      body: { state: "CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE", reason: "GUEST_TEST_GRANT_INTERNAL_UNAVAILABLE" },
    };
  }
}
