import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { irsFirstAdminRouter } from "./irs-first-http.js";
import { resetIrsFirstLedger } from "./irs-first-ledger.js";

async function withServer(principal: { userId: string; tenantId: string; role: string } | null, run: (base: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => principal !== null) as typeof req.isAuthenticated;
    if (principal) {
      req.user = { id: principal.userId } as Express.User;
      req.tenantClaims = { user_id: principal.userId, tenant_id: principal.tenantId, role: principal.role };
    }
    next();
  });
  app.use(irsFirstAdminRouter);
  const server = app.listen(0);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("listen failed");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test.beforeEach(() => resetIrsFirstLedger());

test("IRS-First summary is owner/admin only and keeps payments disabled", async () => {
  await withServer(null, async (base) => {
    const response = await fetch(`${base}/irs-first/summary`);
    assert.equal(response.status, 401);
  });
  await withServer({ userId: "member-1", tenantId: "tenant-a", role: "MEMBER" }, async (base) => {
    const response = await fetch(`${base}/irs-first/summary`);
    assert.equal(response.status, 403);
  });
  await withServer({ userId: "owner-1", tenantId: "tenant-owner", role: "OWNER" }, async (base) => {
    const recorded = await fetch(`${base}/irs-first/sales`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        saleId: "sale-http-1",
        tenantId: "tenant-a",
        grossCents: 10000,
        occurredAt: "2026-12-15T00:00:00.000Z",
      }),
    });
    assert.equal(recorded.status, 201);
    const sale = await recorded.json() as { splitState: string; payments_enabled: boolean };
    assert.equal(sale.splitState, "RESERVED_SPLIT_PENDING_TAX_RATE");
    assert.equal(sale.payments_enabled, false);

    const summary = await fetch(`${base}/irs-first/summary`);
    assert.equal(summary.status, 200);
    const body = await summary.json() as { estimatedTaxRate: string; automaticPayments: boolean; paymentsEnabled: boolean; retainedEarningsCents: number };
    assert.equal(body.estimatedTaxRate, "UNSET");
    assert.equal(body.automaticPayments, false);
    assert.equal(body.paymentsEnabled, false);
    assert.equal(body.retainedEarningsCents, 7900);

    const accounts = await fetch(`${base}/irs-first/accounts`);
    assert.equal(accounts.status, 200);
    const reconciliation = await fetch(`${base}/irs-first/reconciliation`);
    assert.equal(reconciliation.status, 200);
    const banking = await fetch(`${base}/irs-first/banking-capital`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amountCents: 100, source: "RETAINED_EARNINGS" }),
    });
    assert.equal(banking.status, 409);
    const bankingBody = await banking.json() as { state: string; takenFromIrsFirstReserve: boolean };
    assert.equal(bankingBody.state, "BANKING_CAPITAL_FUNDING_RULE_UNSET");
    assert.equal(bankingBody.takenFromIrsFirstReserve, false);
  });
});
