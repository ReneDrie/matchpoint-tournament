# Design: harden-registration-checkout

## Context

See proposal.md. The current flow is: validate, then count seats (no lock), then BEGIN, then INSERT the player, then call Mollie, then INSERT the payment, then COMMIT. Seat counting lives in `occupiedRegistrationSpots()` and `reservedSponsorSpots()`.

## Goals / Non-Goals

**Goals:**

- Correctness under concurrency.
- No orphan payments.
- Bounded load on Mollie.

**Non-Goals:**

- Moving to a separate inventory service.
- Supporting non-iDEAL methods.

## Decisions

- **Locking: `SELECT … FROM tournaments WHERE id=? FOR UPDATE`, then count inside the same transaction.** The scale is one edition and 256 seats, so a single-row lock is simple and sufficient. We rejected the alternative, an inventory table with one row per seat, as more machinery for no gain at this size.
- **One active registration per email: a generated column `active_email_key` = `CONCAT(tournament_id, ':', email)` when the status is pending or confirmed, else NULL, with a UNIQUE index.** MySQL allows multiple NULLs, so this is a real DB guarantee, not a pre-SELECT.
- **Two-phase payment creation.**
  - Tx1: lock, count, insert the player plus a payments row with `status='creating'` and an `idempotency_key`, then commit.
  - Call Mollie with the `Idempotency-Key` header.
  - Tx2: store `provider_payment_id` and the checkout URL.
  - On failure: mark the payment `failed` and the player `expired`.
- **Reconciliation.**
  - `SELECT … FOR UPDATE` on the payment row.
  - Compute `wasPaid` inside the lock.
  - Only send the email after commit, keyed on the transition. Once `email-delivery-queue` lands, this becomes an enqueue.
- **Late payment uses a new status, `refund_required`, rather than auto-refund.** Auto-refund depends on `mollie-refunds` and on legal wording that is still pending.
- **Throttled reconcile: store `last_checked_at` on payments.**

## Decisions taken during implementation (30 November 2026)

- **No Mollie expiry parameter exists.** Mollie's Create payment has no request field to set an expiry: `expiresAt` is response-only, and `dueDate` (a date, not a time) is for slow methods. The checkout therefore cannot be limited to the 15-minute reservation. Decided with the user on 30 November 2026: the expiry requirement is dropped and the late-payment rule (`refund_required` when the edition is full) protects the seat.
- **Unique key without `tournament_id` in the generated column.** MySQL refuses a stored generated column built from `tournament_id`, because of the cascading foreign key on that column. The column `active_email` is the email while the registration is pending or confirmed, else NULL; the unique key is `(tournament_id, active_email)`. The guarantee is the same.
- **Parallel double submit.** Two submits for one email at the same instant: one creates the checkout, the other gets the existing checkout if it is ready, otherwise 409 "try again in a few seconds". Sequential repeats always get the same checkout (200).
- **Fake provider controls.** In `APP_ENV=testing` the fake Mollie reads per-test behaviour from `MOLLIE_FAKE_CONTROL_PATH` and logs each call to `MOLLIE_FAKE_LOG_PATH`. The same idempotency key yields the same fake payment id, like Mollie.
- **Throttle claim.** The status endpoint claims the 30-second window with a conditional `UPDATE … last_checked_at`, so parallel polls cannot both call Mollie.
- **Refund notice** goes to every active Administrator as message type `refund_required_notice`; there is no separate notifications feature.
- **Periodic expiry** (task 3.4, second half) belongs to the job in `scheduled-maintenance` (its tasks 1.3–1.4), which depends on this change. `reconcileMolliePayment()` is the function that job calls.
- **Spotify outage test**: `SPOTIFY_ACCOUNTS_URL` / `SPOTIFY_API_URL` can point at an unreachable address, only when `APP_ENV=testing`.

## Risks / Trade-offs

- [The tournament row lock serialises registrations] → Locks are held for milliseconds and peak load is low; acceptable.
- [The unique key breaks if existing data already has duplicates] → The migration first lists conflicts and expires older pending duplicates.

## Migration Plan

Migration (next free number) adds:

- the statuses `expired` and `refund_required`;
- the `payments.idempotency_key`, `payments.last_checked_at` and `creating` status;
- the generated column and its unique index.

Run the duplicate cleanup query before adding the index.
