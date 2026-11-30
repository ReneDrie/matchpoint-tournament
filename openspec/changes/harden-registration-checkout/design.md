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

## Risks / Trade-offs

- [The tournament row lock serialises registrations] → Locks are held for milliseconds and peak load is low; acceptable.
- [The unique key breaks if existing data already has duplicates] → The migration first lists conflicts and expires older pending duplicates.

## Migration Plan

Migration (next free number) adds:

- the statuses `expired` and `refund_required`;
- the `payments.idempotency_key`, `payments.last_checked_at` and `creating` status;
- the generated column and its unique index.

Run the duplicate cleanup query before adding the index.
