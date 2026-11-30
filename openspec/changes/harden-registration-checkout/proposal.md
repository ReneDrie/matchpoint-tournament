# Proposal: harden-registration-checkout

## Why

The paid registration flow works in the happy path but can oversell seats and charge people twice:

- The public capacity check runs before the transaction, so two people can take the last seat.
- `POST /api/registrations` never checks `registration_deadline_at`, so a direct API call still works after the deadline.
- The Mollie call runs inside the DB transaction. If the commit fails, the payment has no local record and the webhook ignores it.
- No `expiresAt` or `method` is sent to Mollie, and confirmation does not re-check the 15-minute reservation, so slow methods can confirm hours later into a resold seat.
- There is no one-registration-per-email rule, so double submits create two payable checkouts.
- Webhook and status polling read "was paid" outside the lock and can both confirm: that sends two emails, and the first link is already dead.
- Abandoned checkouts stay `payment_pending` forever.

This is OPTIMIZATION_BACKLOG P0 #1, plus defects found in the 2026-11-27 audit.

## What Changes

- Enforce the registration deadline on POST.
- Reserve seats atomically: lock the tournament row and count inside one short transaction.
- Allow one active registration (pending or confirmed) per email per edition. A retry returns the existing checkout.
- Commit the reservation first (`payment_creation_pending`), then call Mollie with an idempotency key and `method=ideal`. Mollie has no request field for an expiry time, so payments after the reservation are handled by the late-payment rule below. Add a recovery path for provider errors.
- Reconcile under a row lock so a payment is confirmed exactly once.
- Late payments after the seat was released are confirmed only if a seat is free. Otherwise they are flagged for staff refund.
- Abandoned checkouts become `expired` once the reservation lapses and Mollie reports expired/canceled/failed.
- The status endpoint returns the stored state and only reconciles with Mollie when the payment is open and at least 30 s old. The confirmation page backs off and stops polling in hidden tabs.
- Overlong input, a Spotify outage and simultaneous waitlist joins return proper errors instead of a 500.
- The webhook no longer calls Mollie for payment ids it does not know.
- Out of scope: actual refunds (`mollie-refunds`), the email queue.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `player-registration`: deadline enforcement, atomic capacity, one registration per email.
- `registration-payments`: payment creation outside the transaction, iDEAL method, exactly-once confirmation, late-payment handling, expiry of abandoned checkouts, cheaper status polling.
- `waitlist`: simultaneous joins never fail.

## Impact

- Registration and payment routes in `backend/public/index.php`, plus `reconcileMolliePayment`
- `backend/src/PaymentGateway.php`
- `PaymentConfirmation.hooks.ts`
- Migration (next free number) for the `expired` status, a unique active-registration key and the payment-creation state
- Integration tests with concurrency
