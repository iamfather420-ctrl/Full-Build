type TransactionalNeonSql = {
  transaction: (queries: PromiseLike<unknown>[]) => Promise<unknown[]>;
};

/**
 * Establishes the tenant GUC as a prior statement in the same transaction.
 * A materialized CTE alone is insufficient: PostgreSQL can evaluate RLS
 * policies before the CTE's set_config() expression has run.
 */
export async function withTenantContext<TQuery extends PromiseLike<unknown>>(
  sql: unknown,
  contextQuery: PromiseLike<unknown>,
  operationQuery: TQuery,
): Promise<Awaited<TQuery>> {
  const results = await (sql as TransactionalNeonSql).transaction([
    contextQuery,
    operationQuery,
  ]);
  if (!Array.isArray(results) || results.length !== 2) {
    throw new Error("Tenant-scoped transaction did not return both statements.");
  }
  return results[1] as Awaited<TQuery>;
}
