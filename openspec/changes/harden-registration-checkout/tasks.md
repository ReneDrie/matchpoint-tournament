# Tasks

## 1. Schema

- [x] 1.1 Migration (next free number) with new statuses, payment columns, duplicate cleanup and the `active_email_key` unique index; mirror in `schema.sql`; verify by applying to a DB seeded with a duplicate pair

## 2. Registration

- [x] 2.1 Enforce the deadline in `POST /api/registrations`; verify an integration test after the deadline returns 409
- [x] 2.2 Move seat counting into a locked transaction; verify a concurrency test that fires 5 parallel registrations at 1 free seat and gets exactly 1 success
- [x] 2.3 Return the existing checkout for a repeat email and 409 for an already-confirmed email; verify integration tests

## 3. Payments

- [x] 3.1 Two-phase payment creation with idempotency key and `method=ideal` (no expiry: Mollie has no request field for it, see design.md); verify the fake provider receives the parameters and a forced provider failure releases the seat
- [x] 3.2 Lock-based reconciliation with exactly-once side effects; verify a parallel webhook+status test yields one mail and one audit row
- [x] 3.3 Late-payment rule with `refund_required` and CRM filter; verify a test paying after expiry into a full edition
- [x] 3.4 Expire abandoned checkouts during reconciliation (the periodic run is `scheduled-maintenance` tasks 1.3–1.4); verify a test
- [x] 3.5 Throttle Mollie calls on the status endpoint and add backoff, visibility pause and a refresh button in `PaymentConfirmation.hooks.ts`; verify with a test counting fake-provider calls
- [x] 3.6 Update `docs/IMPLEMENTATION_STATUS.md` and `OPTIMIZATION_BACKLOG.md` (mark P0 #1 done)

## 4. Robust inputs

- [x] 4.1 Length limits on all public fields with 422 responses; verify tests for registration, waitlist and self-service
- [x] 4.2 Return 503 on Spotify failure or timeout; verify a test with an unreachable Spotify stub
- [x] 4.3 Look up the payment locally before calling Mollie in the webhook; verify the fake provider receives no call for an unknown id
- [x] 4.4 Assign waitlist positions under the tournament lock; verify a parallel-join test
