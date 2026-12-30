# IRS-First revenue ledger

SOLVEX sequesters 21% of every marketplace sale as `IRS_FIRST_GOVERNMENT_FUNDING_RESERVE` before any remainder is classified as operating capital.

There is no live payment or marketplace checkout path yet. Payments remain disabled. The ledger hook is `recordMarketplaceSale`. When a future sale event exists, that hook must run before operating capital is released.

## Split

- `irsFirstRate` is `0.21`.
- Rounding is half-up to integer cents. The remainder after the reserve is operating capital.
- `estimatedTaxRate` defaults to `UNSET`.
- While the tax rate is unset, the whole reserve is held as `RESERVED_SPLIT_PENDING_TAX_RATE`. No gift is computed or queued.
- When the rate is configured:
  - `TAX_LIABILITY_RESERVE` = min(sale × estimatedTaxRate, 21% reserve), destination `EFTPS`
  - `PUBLIC_DEBT_GIFT` = 21% reserve − tax portion, destination `TREASURY_GIFTS_TO_REDUCE_PUBLIC_DEBT`

## True-up

When the owner records actual taxes paid for a period, the ledger appends correction entries. History is never edited. The gift cannot go negative. If taxes exceed the reserve, the shortfall is recorded and nothing is drawn from the gift.

## Remittance

Both queues stay `PENDING_OWNER_REMITTANCE`. The system never pays EFTPS or Pay.gov automatically.

## Admin reads

OWNER/ADMIN:

- `GET /irs-first/summary`
- `GET /irs-first/ledger`
- `GET /irs-first/remittances`
- `POST /irs-first/sales` records a sale event only
- `POST /irs-first/true-up`

Migration `packages/db/migrations/0034_irs_first_revenue_ledger.sql` is additive and is never auto-applied.
