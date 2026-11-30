# Design: privacy-retention

## Context

The hosting has cron and PHP CLI only. Payments reference players with `RESTRICT`, so rows cannot be deleted.

## Goals / Non-Goals

**Goals:**

- Meet the 90-day commitment automatically.

**Non-Goals:**

- Anonymising financial records that bookkeeping law requires to be kept. Payment amounts and dates stay; only their link to personal data is removed.

## Decisions

- **Update, don't delete.**
  - Players: set personal fields to NULL or to placeholders, set `anonymized_at`, and keep `player_number`.
  - Audit payloads: rewrite them with `JSON_REMOVE`/`JSON_SET`.
- **Batching.** One transaction per edition and per table, which is small at this scale.
- **Schedule.** Daily cron at 03:30, plus an hourly credential purge.

## Risks / Trade-offs

- [Irreversible data loss if the date logic is wrong] → Mitigate with a dry run, tests at 89 and 91 days, and a log of the run with counts.
- [Bookkeeping retention conflicts] → The legal input decides which payment fields must be kept. The design keeps amounts, dates and provider ids.

## Open Questions

- Confirm with the legal entity whether invoice-relevant payer names must be kept for 7 years. If so, keep the name on the payment only, not on the player.
