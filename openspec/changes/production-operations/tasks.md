# Tasks

## 1. CI

- [ ] 1.1 Add `.github/workflows/ci.yml` with check and integration jobs; verify a green run on a branch
- [ ] 1.2 Add a frontend unit test runner (Vitest with jsdom) and an `npm run test:unit` script included in `npm test`; verify with one hook test using fake timers

## 2. Test coverage

- [ ] 2.1 Integration tests for waitlist invite → registration and staff invitation accept; verify in CI
- [ ] 2.2 Integration tests for password reset end to end and rate limits (429s); verify in CI
- [ ] 2.3 Integration tests for export authorisation, image/SVG upload and Spotify fallback (503); verify in CI

## 3. Operations

- [ ] 3.1 `backend/bin/backup.sh` with retention and a documented restore; verify a restore drill into a fresh Docker DB including uploads
- [ ] 3.2 Write `docs/RUNBOOK_EVENT_DAY.md`; verify by a dry-run walkthrough with a Host
- [ ] 3.3 Write `docs/STAGING_CHECKLIST.md`, including a check of which client IP PHP sees on TransIP (direct or via a proxy), the cron interval and the PHP handler; verify by completing it on TransIP staging
- [ ] 3.4 Structured request log (route, status, duration, response bytes, correlation id; no tokens, cookies or personal data) with separate timings for Mollie, Brevo and Spotify calls; verify log lines for one request and a grep proving no email address is logged

## 4. Status realignment

- [ ] 4.1 Correct `docs/IMPLEMENTATION_STATUS.md` (mark broken ✅ items, remove stale lines, link each open item to its OpenSpec change) and README inaccuracies (seeded admin, migrations claim); verify review by the project owner
