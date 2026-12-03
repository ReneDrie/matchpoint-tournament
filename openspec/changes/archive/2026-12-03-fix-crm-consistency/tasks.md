# Tasks

## 1. Seats and status rules

- [x] 1.1 Add `availableSeats()` and use it in manual add and reactivation; verify integration tests with a live reservation and a full edition
- [x] 1.2 Check sponsor allowance only on link change; verify cancelling a player of an inactive sponsor succeeds
- [x] 1.3 Block lowering package/override below assigned players; verify 409 test
- [x] 1.4 Restrict check-in to confirmed players and hide the action in the UI otherwise; verify test and browser check

## 2. Broadcasts

- [x] 2.1 Send previewed ids only, filter eligible statuses, add dry-run count to confirm dialog; verify integration test with a cancelled selected player

## 3. Player data

- [x] 3.1 Migration (next free number) adding and backfilling `no_association_membership`; mirror in `schema.sql`; verify on a seeded DB
- [x] 3.2 Shared qualification validator used by registration, admin PATCH and self-service; verify tests for each path
- [x] 3.3 Spotify reselection and link clearing in self-service; verify test and browser check
- [x] 3.4 Update `docs/IMPLEMENTATION_STATUS.md` section 2

## 4. Consent, sponsors and audit

- [x] 4.1 Record "added by staff" instead of stamping acceptance (new numbered migration) and send the information email; verify integration test on the stored fields and the queued email
- [x] 4.2 Validate sponsor website URLs; verify a 422 test
- [x] 4.3 Sponsor delete with logo and slide cleanup; verify tests incl. the 409 with linked players
- [x] 4.4 Per-sponsor invoice amount (new numbered migration) in API and Sponsors UI; verify test and browser check
- [x] 4.5 Store the edition on check-in audit entries; verify the audit filter test

## 5. Overview

- [x] 5.1 Replace the hard-coded progress, empty "Eerstvolgende wedstrijden" and unsorted "Laatste inschrijvingen" on the overview with data from a small overview endpoint; verify integration test and browser check as Host
