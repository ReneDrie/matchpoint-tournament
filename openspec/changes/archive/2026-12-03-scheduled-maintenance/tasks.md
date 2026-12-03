# Tasks

## 1. Job

- [x] 1.1 Move reconcile and expiry logic into shared functions under `backend/src/`; verify the existing integration tests still pass
- [x] 1.2 Add `bin/maintenance.php` with the lock, `--only` and `--dry-run`; verify a test that a second concurrent run exits
- [x] 1.3 Payment and refund reconciliation step; verify a missed-webhook integration test confirms the player with one email
- [x] 1.4 Reservation and waitlist expiry steps, and remove the write from the waitlist GET; verify tests at 20 minutes and 49 hours
- [x] 1.5 Orphaned upload removal; verify a test with one referenced and one unreferenced file
- [x] 1.6 Document the cron line in `docs/DEPLOYMENT_TRANSIP.md` and update `docs/IMPLEMENTATION_STATUS.md`
