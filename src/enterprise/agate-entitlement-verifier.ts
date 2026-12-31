import { withTenantContext } from "./tenant-context.js";
import type { AgateEntitlementVerifier } from "../security/AgateNodeIdentity.js";

export class EnterpriseAgateEntitlementVerifier implements AgateEntitlementVerifier {
  async assertEntitled(input: { tenantId: string; companyName: string; solutionId: string; nodeId: string }): Promise<void> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.tenantId)) {
      throw new Error("AGATE_BLOCKED:TENANT_ID_INVALID");
    }
    const match = /^NODE-([0-9]{2,6})$/.exec(input.nodeId);
    if (!match) throw new Error("AGATE_BLOCKED:NODE_ID_INVALID");
    const nodeNumber = Number(match[1]);
    if (!Number.isSafeInteger(nodeNumber) || nodeNumber < 1 || nodeNumber > 999999) {
      throw new Error("AGATE_BLOCKED:NODE_ID_INVALID");
    }
    const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
    if (!url) throw new Error("AGATE_BLOCKED:ENTERPRISE_ENTITLEMENT_DATABASE_UNAVAILABLE");
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(url);
    const rows = await withTenantContext(
      sql,
      sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`,
      sql`WITH ctx AS MATERIALIZED (
        SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
      )
      SELECT n.node_number
      FROM solvex_enterprise.business_nodes n
      CROSS JOIN ctx
      WHERE n.tenant_id = ctx.tenant_id::uuid
        AND n.node_number = ${nodeNumber}
        AND n.company_name = ${input.companyName}
        AND n.solution_id = ${input.solutionId}
        AND n.state IN ('AVAILABLE','INVITED','ACTIVE')`
    );
    if (rows.length !== 1) throw new Error("AGATE_BLOCKED:COMPANY_SOLUTION_NODE_ENTITLEMENT_NOT_FOUND");
  }
}
