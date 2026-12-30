-- Additive IRS-First account separation: retained earnings and future banking capital.
-- Never auto-applied. Does not move money, enable payments, or authorize remittance.
-- Apply only after reviewed enterprise migrations and explicit owner authorization.

ALTER TABLE solvex_enterprise.irs_first_revenue_ledger
  DROP CONSTRAINT IF EXISTS irs_first_revenue_ledger_entry_type_check;

ALTER TABLE solvex_enterprise.irs_first_revenue_ledger
  ADD CONSTRAINT irs_first_revenue_ledger_entry_type_check
  CHECK (entry_type IN (
    'SALE_RECORDED',
    'IRS_FIRST_GOVERNMENT_FUNDING_RESERVE',
    'RESERVED_SPLIT_PENDING_TAX_RATE',
    'TAX_LIABILITY_RESERVE',
    'PUBLIC_DEBT_GIFT',
    'OPERATING_CAPITAL',
    'RETAINED_EARNINGS',
    'PERIOD_TRUE_UP_TAX',
    'PERIOD_TRUE_UP_GIFT',
    'PERIOD_TRUE_UP_SHORTFALL',
    'GIFT_FINALIZED',
    'SALE_BLOCKED',
    'BANKING_CAPITAL_BLOCKED'
  ));

ALTER TABLE solvex_enterprise.irs_first_revenue_ledger
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT
    CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 160);

CREATE UNIQUE INDEX IF NOT EXISTS irs_first_ledger_sale_idempotency_uidx
  ON solvex_enterprise.irs_first_revenue_ledger (tenant_id, idempotency_key)
  WHERE entry_type = 'SALE_RECORDED' AND idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS solvex_enterprise.irs_first_banking_capital_ledger (
  sequence BIGSERIAL PRIMARY KEY,
  entry_id UUID NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL DEFAULT 'SOLVEX_OWNER' CHECK (tenant_id = 'SOLVEX_OWNER'),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('BANKING_CAPITAL_BLOCKED')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents = 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  funding_rule_status TEXT NOT NULL CHECK (funding_rule_status = 'UNSET'),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  previous_sha256 CHAR(64) NOT NULL CHECK (previous_sha256 ~ '^[a-f0-9]{64}$'),
  entry_sha256 CHAR(64) NOT NULL CHECK (entry_sha256 ~ '^[a-f0-9]{64}$'),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  ALTER TABLE solvex_enterprise.irs_first_banking_capital_ledger ENABLE ROW LEVEL SECURITY;
  ALTER TABLE solvex_enterprise.irs_first_banking_capital_ledger FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS irs_first_banking_capital_ledger_tenant_isolation
    ON solvex_enterprise.irs_first_banking_capital_ledger;
  CREATE POLICY irs_first_banking_capital_ledger_tenant_isolation
    ON solvex_enterprise.irs_first_banking_capital_ledger
    FOR ALL
    USING (tenant_id = current_setting('app.tenant_id', true) OR current_setting('app.tenant_id', true) = 'SOLVEX_OWNER')
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true) OR current_setting('app.tenant_id', true) = 'SOLVEX_OWNER');

  REVOKE ALL ON solvex_enterprise.irs_first_banking_capital_ledger FROM PUBLIC;
  REVOKE UPDATE, DELETE ON solvex_enterprise.irs_first_revenue_ledger FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT SELECT, INSERT ON solvex_enterprise.irs_first_banking_capital_ledger TO solvex_enterprise_runtime;
    GRANT USAGE, SELECT ON SEQUENCE solvex_enterprise.irs_first_banking_capital_ledger_sequence_seq
      TO solvex_enterprise_runtime;
    REVOKE UPDATE, DELETE ON solvex_enterprise.irs_first_revenue_ledger FROM solvex_enterprise_runtime;
    REVOKE UPDATE, DELETE ON solvex_enterprise.irs_first_banking_capital_ledger FROM solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    REVOKE ALL ON solvex_enterprise.irs_first_banking_capital_ledger FROM solvex_enterprise_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    REVOKE ALL ON solvex_enterprise.irs_first_banking_capital_ledger FROM solvex_enterprise_verifier;
  END IF;
END $$;
