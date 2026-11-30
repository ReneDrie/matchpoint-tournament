# Design: production-operations

## Context

The integration suite already starts an isolated MySQL and API with `docker-compose.integration.yml`. GitHub-hosted runners have Docker.

## Goals / Non-Goals

**Goals:**

- Every push is verified.
- The team is ready for the event day.

**Non-Goals:**

- Continuous deployment to TransIP. Deploys stay manual and documented.

## Decisions

- **CI.** Two jobs:
  - `check`: npm ci, lint, format check, `tsc --noEmit`, `npm test`.
  - `integration`: docker compose up, then `npm run test:integration`.
- **Fix the existing typecheck error first.** `tsc` currently fails with TS2339 in `Schedule.tsx`, which `improve-schedule-planning` fixes. Until that lands, CI runs typecheck as non-blocking.
- **Backups.**
  - Nightly `mysqldump --single-transaction` plus a `tar` of `uploads/`, copied to off-host storage that the user still has to choose.
  - Keep 14 daily and 8 weekly copies.
  - Run a restore drill before every event.
- **Status doc.** It stays as the progress log. OpenSpec owns the requirements, and each status entry links to its OpenSpec change name.

## Risks / Trade-offs

- [Off-host backup target unknown] → Document the options (TransIP Stack, an S3-compatible bucket) and track the choice as a production input.

## Open Questions

- Which off-host backup target to use. This does not change the tasks, only one config value.

## Decisions taken during implementation

- **Typecheck blocks CI.** The TS2339 error in `Schedule.tsx` mentioned above no longer occurs (`tsc` is clean), so the `check` job runs typecheck as a normal, blocking step.
- **CI.**
  - The `check` job runs `npm run check`, `npm test` (build, rendered pages, Vitest, PHP unit tests) and `php -l` on all backend PHP files. It uses Node 24 and PHP 8.3.
  - The `integration` job runs `npm run test:integration` and then the restore drill.
  - Superseded runs on the same ref are cancelled.
- **Frontend unit tests.**
  - Vitest 3 with jsdom and Testing Library (pinned versions). Tests sit next to the code as `*.test.ts`. `npm run test:unit` runs them, and `npm test` includes them.
  - The fake-timer tests for the poller and slideshow (added in `fix-event-day-displays` with `node:test`) moved to Vitest, so there is one runner.
  - New hook tests cover `usePolledResource`: ETag revalidation, offline with data kept, a cached feed after a reload, and a stale poll after `replace()`.
- **Test gaps.** Most listed gaps were already covered by the earlier changes:
  - staff invitation accept;
  - password reset end to end;
  - rate limits and 429s;
  - export authorisation;
  - SVG and image uploads;
  - the Spotify 503.

  The new test is waitlist invite → registration. It covers no invite without a free seat, the seat held for the invitee, a wrong email getting 410, registration with the token, and the token being single-use.

- **Backups.**
  - `bin/backup.sh` reads `DB_*` from the environment or `.env` without executing it. The password goes in a temporary defaults file, never on the command line.
  - The dump is `mysqldump --single-transaction --no-tablespaces`, with `--set-gtid-purged=OFF` only when the tool supports it (MySQL, not MariaDB). Uploads are archived with `tar`, and both files get SHA-256 checksums.
  - Sundays are also copied to `weekly/`. The newest 14 daily and 8 weekly sets are kept.
  - The optional `BACKUP_SYNC_COMMAND` handles the off-host copy, whose target is still open.
  - `bin/restore.sh` checks the checksums, needs `--yes`, and keeps the old uploads next to the new ones.
  - The drill (`deploy/rehearsal/backup-restore-drill.sh`) restores into a fresh MySQL container. It compares row counts and uploads (including `.htaccess`) and checks retention. It runs in CI.
- **Request log (`Matchpoint\RequestLog`).**
  - Each line holds time, correlation id (`X-Request-Id`, taken from the request when it is 8–64 safe characters, otherwise generated), method, route pattern, status, duration, response bytes, and per-service milliseconds for Mollie, Brevo and Spotify.
  - Route segments become `{id}` (numbers) or `{x}` (anything unexpected, such as an email address in a path). Query strings, bodies, cookies and IPs are never logged.
  - Lines go to `REQUEST_LOG_PATH` (`{date}` gives one file per day), otherwise to PHP's error log. OPTIONS preflights are not logged.
  - Log retention is left to `privacy-retention` and `scheduled-maintenance`; the lines hold no personal data.
- **Documents.** `docs/RUNBOOK_EVENT_DAY.md` and `docs/STAGING_CHECKLIST.md` are written in Dutch like the other project docs. Their verification steps are the ones that stay open:
  - 3.2: a dry run with a Host;
  - 3.3: completing the checklist on TransIP staging;
  - 4.1: the owner's review of the realigned status doc.
