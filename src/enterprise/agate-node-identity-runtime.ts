import { AgateNodeIdentityService, type AgateDbPool } from "../security/AgateNodeIdentity.js";
import { EnterpriseAgateEntitlementVerifier } from "./agate-entitlement-verifier.js";

export async function createAgateNodeIdentityService(tenantId: string): Promise<AgateNodeIdentityService> {
  const connectionString = process.env.SOLVEX_AGATE_DATABASE_URL ?? "";
  const rootKey = process.env.SOLVEX_NODE_KEY_ENCRYPTION_KEY ?? "";
  if (!connectionString) throw new Error("AGATE_BLOCKED:SOLVEX_AGATE_DATABASE_URL_NOT_CONFIGURED");
  if (!/^[a-fA-F0-9]{64}$/.test(rootKey)) throw new Error("AGATE_BLOCKED:SOLVEX_NODE_KEY_ENCRYPTION_KEY_NOT_CONFIGURED");
  const { Pool } = await import("@neondatabase/serverless");
  const pool = new Pool({ connectionString, max: 3 });
  return new AgateNodeIdentityService(
    pool as unknown as AgateDbPool,
    tenantId,
    rootKey,
    new EnterpriseAgateEntitlementVerifier(),
  );
}
