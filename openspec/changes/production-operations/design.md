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
