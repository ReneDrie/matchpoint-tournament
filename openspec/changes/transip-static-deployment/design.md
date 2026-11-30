# Design: transip-static-deployment

## Context

- **Frontend:** vinext (a Next-compatible framework on Vite), set up as a Cloudflare Worker starter. vinext supports `output: 'export'` per its README.
- **Backend:** a single front controller in `backend/public/index.php` that reads env with `getenv()`.
- **Target hosting:** TransIP shared Apache with PHP. There is no Node at runtime and no root access, but `.htaccess` and `.user.ini` are possible.

## Goals / Non-Goals

**Goals:**

- One documented, repeatable build-and-upload path.
- Staging under `/tournament`.

**Non-Goals:**

- A containerised production deployment.
- A CDN.

## Decisions

- **Stay on vinext with `output: 'export'`, and drop the Cloudflare plugin.** Before committing, verify that vinext's export handles `basePath`, client `useSearchParams` and every route. If it does not, switch the frontend build to plain Next.js static export, which has the same App Router API. This is the spike in task 1.1. Both options produce the same files, so the specs do not change either way.
- **Directory layout on TransIP:**
  - `~/domains/<d>/public_html/tournament/` holds the static export plus `.htaccess`.
  - `public_html/tournament/api/` holds only the contents of `backend/public`.
  - `~/matchpoint/` holds `src/`, `vendor/`, `bin/`, `database/` and `.env`, outside the web root.
  - `index.php` resolves its includes from a configurable `APP_ROOT`.
  - We rejected the alternative of keeping `backend/` intact under the web root with deny rules. One missing deny rule would expose secrets.
- **Environment loading.** Add a tiny `.env` loader that reads `APP_ROOT/.env` if `getenv` is empty. `SetEnv` is not reliable across PHP-FPM handlers.
- **Time.** Store and compare everything in UTC: PHP `date_default_timezone_set('UTC')` and MySQL `SET time_zone = '+00:00'` on connect. Convert to the tournament time zone only for display and for the age and deadline rules.
- **Migrations.**
  - `001_baseline.sql` creates the prototype structure that `002` expects. If that structure cannot be reconstructed, the runner marks `001`–`010` as applied when it finds a database that already has `players.singles_rating`.
  - Migrations from other changes take the next free number when they are built.
  - An alignment migration adds the missing FKs and indexes. Its preflight SELECTs report orphan rows before the FKs are added.
- **Schema diff check.** `bin/schema-diff.php` compares `information_schema` between two databases. It runs in the integration Docker setup.

## Risks / Trade-offs

- [vinext export gaps] → The spike happens first, and the fallback is plain Next.js.
- [Orphan rows block the new FKs on an existing prototype database] → The preflight report and a cleanup script run before the alignment migration.
- [Converting stored timestamps to UTC] → A one-off migration converts existing `DATETIME` values from the current server zone.

## Migration Plan

1. Merge the code changes.
2. Run the export locally.
3. Upload to a TransIP staging path.
4. Run `bin/migrate.php`.
5. Run the Mollie test payment on staging.

Rollback: keep the previous upload folder as `tournament.prev/` and swap the directory names back.
