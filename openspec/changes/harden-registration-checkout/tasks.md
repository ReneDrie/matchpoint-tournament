# Tasks

## 1. Schema

- [ ] 1.1 Migration (next free number) with new statuses, payment columns, duplicate cleanup and the `active_email_key` unique index; mirror in `schema.sql`; verify by applying to a DB seeded with a duplicate pair

## 2. Registration

- [ ] 2.1 Enforce the deadline in `POST /api/registrations`; verify an integration test after the deadline returns 409
- [ ] 2.2 Move seat counting into a locked transaction; verify a concurrency test that fires 5 parallel registrations at 1 free seat and gets exactly 1 success
- [ ] 2.3 Return the existing checkout for a repeat email and 409 for an already-confirmed email; verify integration tests

## 3. Payments

- [ ] 3.1 Two-phase payment creation with idempotency key, `method=ideal`, `expiresAt`; verify the fake provider receives the parameters and a forced provider failure releases the seat
- [ ] 3.2 Lock-based reconciliation with exactly-once side effects; verify a parallel webhook+status test yields one mail and one audit row
- [ ] 3.3 Late-payment rule with `refund_required` and CRM filter; verify a test paying after expiry into a full edition
- [ ] 3.4 Expire abandoned checkouts during reconciliation and in the job from `scheduled-maintenance`; verify a test
- [ ] 3.5 Throttle Mollie calls on the status endpoint and add backoff, visibility pause and a refresh button in `PaymentConfirmation.hooks.ts`; verify with a test counting fake-provider calls
- [ ] 3.6 Update `docs/IMPLEMENTATION_STATUS.md` and `OPTIMIZATION_BACKLOG.md` (mark P0 #1 done)

## 4. Robust inputs

- [ ] 4.1 Length limits on all public fields with 422 responses; verify tests for registration, waitlist and self-service
- [ ] 4.2 Return 503 on Spotify failure or timeout; verify a test with an unreachable Spotify stub
- [ ] 4.3 Look up the payment locally before calling Mollie in the webhook; verify the fake provider receives no call for an unknown id
- [ ] 4.4 Assign waitlist positions under the tournament lock; verify a parallel-join test
