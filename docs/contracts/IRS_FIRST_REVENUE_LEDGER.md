# IRS-First revenue ledger

SOLVEX sequesters 21% of every marketplace sale as `IRS_FIRST_GOVERNMENT_FUNDING_RESERVE` before any remainder is classified as retained earnings.

Payments remain disabled. The ledger never moves money or initiates remittances. Canonical marketplace sale events call `recordMarketplaceSale` before retained earnings are classified. Live checkout is still disabled.

## Split

- `irsFirstRate` is `0.21`.
- Rounding is half-up to integer cents. The remainder after the reserve is operating capital and is separately accounted as retained earnings.
- `estimatedTaxRate` defaults to `UNSET`.
- While the tax rate is unset, the whole reserve is held as `RESERVED_SPLIT_PENDING_TAX_RATE`. No gift is computed or queued.
- When the rate is configured:
  - `TAX_LIABILITY_RESERVE` = min(sale × estimatedTaxRate, 21% reserve), destination `EFTPS`
  - `PUBLIC_DEBT_GIFT` = 21% reserve − tax portion, destination `TREASURY_GIFTS_TO_REDUCE_PUBLIC_DEBT`

## Separate accounts

Balances are derived only from the hash-chained entries:

- IRS-First 21% reserve
- Estimated tax reserves
- Actual tax liability
- Provisional gifts
- Finalized gifts
- Retained earnings
- Future SOLVEX banking capital

The banking-capital funding rule is `UNSET`. Capitalization fails closed with `BANKING_CAPITAL_FUNDING_RULE_UNSET` and never draws from the 21% pool, tax accounts, gifts, or retained earnings.

## True-up

When the owner records actual taxes paid for a period, the ledger appends correction entries and a `GIFT_FINALIZED` entry. History is never edited. The gift cannot go negative. If taxes exceed the reserve, the shortfall is recorded and nothing is drawn from the gift.

## Integrity and access

- Ledger rows are append-only.
- Each sale event requires an idempotency key. Replay of the same key and amount returns the original record. A conflicting replay is rejected.
- Reads and writes are OWNER/ADMIN only. ADMIN access is tenant-scoped. Tenant identity is taken from the session.
- Fabricated balances are rejected: reports recompute totals from the verified hash chain.

## Remittance

Both queues stay `PENDING_OWNER_REMITTANCE`. The system never pays EFTPS or Pay.gov automatically.

## Admin reads and writes

OWNER/ADMIN:

- `GET /irs-first/summary`
- `GET /irs-first/ledger`
- `GET /irs-first/accounts`
- `GET /irs-first/reconciliation`
- `GET /irs-first/remittances`
- `POST /irs-first/sales` records a sale event only
- `POST /irs-first/marketplace-sales` records a sale from a published verified product
- `POST /irs-first/true-up`
- `POST /irs-first/banking-capital` fails closed while the funding rule is unset

Migrations `packages/db/migrations/0034_irs_first_revenue_ledger.sql` and `packages/db/migrations/0036_irs_first_retained_earnings_and_banking_capital.sql` are additive and never auto-applied.
