# Proposal: production-operations

## Why

The plan's milestone 5 items that are about operating the system rather than how it behaves are all ⬜ or missing:

- There is no CI, even though the repo is on GitHub.
- There is no backup/restore procedure that covers both the database and `uploads/`.
- There is no event-day runbook.
- There is no staging acceptance checklist.

Integration tests cover only three subtests (auth/CSRF, Host invite and deactivate, one paid registration). Waitlist, self-service, password reset, uploads, export authorisation, rate limits and public payload privacy have no tests at all. Several ✅ items in the status doc turned out to be broken. They would have been caught by tests (the access-link 500, the slideshow stopping after one slide).

## What Changes

- Add a GitHub Actions CI pipeline that runs lint, typecheck, unit tests and the Docker integration suite on every push and PR.
- Add a frontend unit test runner; today only the built output is tested, so hooks cannot be unit tested.
- Add request logging with timings, so failures on event day can be diagnosed (backlog section 1).
- Fill integration test gaps not owned by another change:
  - waitlist invite to registration
  - password reset end to end
  - staff invitation accept
  - export authorisation
  - rate limits
  - image and SVG upload
  - Spotify fallback
- Add `bin/backup.sh` for a MySQL dump plus an uploads archive, with retention, and a restore drill documented and tested on staging.
- Write `docs/RUNBOOK_EVENT_DAY.md`. It covers the health check, a printed fallback bracket/programme, presentation fallback, wifi loss, Host device setup, contact points and recovery steps.
- Write a staging acceptance checklist: a Mollie test payment, the Brevo sender, HTTPS, cron jobs and a restore drill.
- Bring `docs/IMPLEMENTATION_STATUS.md` back in line with reality. The audit found ✅ items that are broken or stale, and it should point to OpenSpec changes as the work queue.
- Out of scope: behaviour changes (covered by the other changes) and load testing (backlog Fase A, measured on staging later).

## Capabilities

### New Capabilities

None. This change is tooling, tests and documentation, so `skip_specs` is set.

### Modified Capabilities

None.

## Impact

- `.github/workflows/ci.yml`
- `tests/integration/*`
- `backend/bin/backup.sh`
- `docs/RUNBOOK_EVENT_DAY.md`
- `docs/STAGING_CHECKLIST.md`
- `docs/IMPLEMENTATION_STATUS.md`
