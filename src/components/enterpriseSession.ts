export type EnterpriseAuthState = "checking" | "signed-out" | "signed-in" | "error";

export type VerifiedEnterpriseSession = {
  state: "AUTHENTICATED_TENANT_BOUNDARY_ACTIVE";
  user_id: string;
  tenant_id: string;
  role: string;
};

export function isVerifiedEnterpriseSession(value: unknown): value is VerifiedEnterpriseSession {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const session = value as Record<string, unknown>;
  return session.state === "AUTHENTICATED_TENANT_BOUNDARY_ACTIVE" &&
    typeof session.user_id === "string" && session.user_id.length > 0 &&
    typeof session.tenant_id === "string" && session.tenant_id.length > 0 &&
    typeof session.role === "string" && session.role.length > 0;
}

export function classifyEnterpriseSession(status: number, payload: unknown): EnterpriseAuthState {
  if (status === 401) return "signed-out";
  if (status === 200 && isVerifiedEnterpriseSession(payload)) return "signed-in";
  return "error";
}
