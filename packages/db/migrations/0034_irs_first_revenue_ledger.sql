-- Additive IRS-First government-funding ledger.
-- Never auto-applied. Does not move money, enable payments, or authorize remittance.
-- Apply only after reviewed enterprise migrations and explicit owner authorization.

CREATE TABLE IF NOT EXISTS solvex_enterprise.irs_first_revenue_ledger (
  sequence BIGSERIAL PRIMARY KEY,
  entry_id UUID NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL CHECK (char_length(tenant_id) BETWEEN 1 AND 120),
  sale_id TEXT CHECK (sale_id IS NULL OR char_length(sale_id) BETWEEN 1 AND 120),
  period_id TEXT CHECK (period_id IS NULL OR period_id ~ '^[0-9]{4}-(0[1-9]|1[0-2]|Q[1-4])$'),
  entry_type TEXT NOT NULL CHECK (entry_type IN (
    'SALE_RECORDED',
    'IRS_FIRST_GOVERNMENT_FUNDING_RESERVE',
    'RESERVED_SPLIT_PENDING_TAX_RATE',
    'TAX_LIABILITY_RESERVE',
    'PUBLIC_DEBT_GIFT',
    'OPERATING_CAPITAL',
    'PERIOD_TRUE_UP_TAX',
    'PERIOD_TRUE_UP_GIFT',
    'PERIOD_TRUE_UP_SHORTFALL',
    'SALE_BLOCKED'
  )),
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  destination TEXT,
  remittance_status TEXT CHECK (remittance_status IS NULL OR remittance_status = 'PENDING_OWNER_REMITTANCE'),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  previous_sha256 CHAR(64) NOT NULL CHECK (previous_sha256 ~ '^[a-f0-9]{64}$'),
  entry_sha256 CHAR(64) NOT NULL CHECK (entry_sha256 ~ '^[a-f0-9]{64}$'),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.irs_first_remittance_queue (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL CHECK (char_length(tenant_id) BETWEEN 1 AND 120),
  sale_id TEXT,
  period_id TEXT,
  allocation TEXT NOT NULL CHECK (allocation IN ('TAX_LIABILITY_RESERVE', 'PUBLIC_DEBT_GIFT')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  destination TEXT NOT NULL CHECK (destination IN ('EFTPS', 'TREASURY_GIFTS_TO_REDUCE_PUBLIC_DEBT')),
  status TEXT NOT NULL DEFAULT 'PENDING_OWNER_REMITTANCE'
    CHECK (status = 'PENDING_OWNER_REMITTANCE'),
  automatic_payment BOOLEAN NOT NULL DEFAULT FALSE CHECK (automatic_payment = FALSE),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS solvex_enterprise.irs_first_period_true_ups (
  id UUID PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'SOLVEX_OWNER' CHECK (tenant_id = 'SOLVEX_OWNER'),
  period_id TEXT NOT NULL CHECK (period_id ~ '^[0-9]{4}-(0[1-9]|1[0-2]|Q[1-4])$'),
  actual_taxes_paid_cents BIGINT NOT NULL CHECK (actual_taxes_paid_cents >= 0),
  reserve_cents BIGINT NOT NULL CHECK (reserve_cents >= 0),
  tax_allocated_cents BIGINT NOT NULL CHECK (tax_allocated_cents >= 0),
  gift_allocated_cents BIGINT NOT NULL CHECK (gift_allocated_cents >= 0),
  shortfall_cents BIGINT NOT NULL CHECK (shortfall_cents >= 0),
  recorded_by TEXT NOT NULL CHECK (char_length(recorded_by) BETWEEN 1 AND 160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS irs_first_ledger_tenant_sale_idx
  ON solvex_enterprise.irs_first_revenue_ledger (tenant_id, sale_id, sequence);
CREATE INDEX IF NOT EXISTS irs_first_ledger_period_idx
  ON solvex_enterprise.irs_first_revenue_ledger (period_id, sequence);

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'irs_first_revenue_ledger',
    'irs_first_remittance_queue',
    'irs_first_period_true_ups'
  ] LOOP
    EXECUTE format('ALTER TABLE solvex_enterprise.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE solvex_enterprise.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON solvex_enterprise.%I',
      table_name || '_tenant_isolation', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON solvex_enterprise.%I FOR ALL USING (tenant_id = current_setting(''app.tenant_id'', true) OR current_setting(''app.tenant_id'', true) = ''SOLVEX_OWNER'') WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true) OR current_setting(''app.tenant_id'', true) = ''SOLVEX_OWNER'')',
      table_name || '_tenant_isolation', table_name
    );
  END LOOP;

  REVOKE ALL ON solvex_enterprise.irs_first_revenue_ledger FROM PUBLIC;
  REVOKE ALL ON solvex_enterprise.irs_first_remittance_queue FROM PUBLIC;
  REVOKE ALL ON solvex_enterprise.irs_first_period_true_ups FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_runtime') THEN
    GRANT USAGE ON SCHEMA solvex_enterprise TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.irs_first_revenue_ledger TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.irs_first_remittance_queue TO solvex_enterprise_runtime;
    GRANT SELECT, INSERT ON solvex_enterprise.irs_first_period_true_ups TO solvex_enterprise_runtime;
    GRANT USAGE, SELECT ON SEQUENCE solvex_enterprise.irs_first_revenue_ledger_sequence_seq
      TO solvex_enterprise_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_worker') THEN
    REVOKE ALL ON solvex_enterprise.irs_first_revenue_ledger FROM solvex_enterprise_worker;
    REVOKE ALL ON solvex_enterprise.irs_first_remittance_queue FROM solvex_enterprise_worker;
    REVOKE ALL ON solvex_enterprise.irs_first_period_true_ups FROM solvex_enterprise_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'solvex_enterprise_verifier') THEN
    REVOKE ALL ON solvex_enterprise.irs_first_revenue_ledger FROM solvex_enterprise_verifier;
    REVOKE ALL ON solvex_enterprise.irs_first_remittance_queue FROM solvex_enterprise_verifier;
    REVOKE ALL ON solvex_enterprise.irs_first_period_true_ups FROM solvex_enterprise_verifier;
  END IF;
END $$;
