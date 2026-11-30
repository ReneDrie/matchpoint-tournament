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

## Decisions taken during implementation (30 November 2026)

- **Spike 1.1: switched to plain Next.js static export.** vinext 0.0.50 exports all routes without a base path, but with `basePath=/tournament` its prerender requests omit the prefix and every route is skipped. Next.js 16 was already a dependency and exports all 18 routes. vinext, Vite, the Cloudflare plugin and Wrangler are removed; `npm run dev` is now `next dev`.
- **`trailingSlash: true`.** Each route is a folder with `index.html`, so Apache serves deep links without rewrite rules. Next also writes a folder per route for its data files, which made the `.html` + rewrite variant loop with `mod_dir`.
- **`NEXT_PUBLIC_API_URL` is the URL in front of `/api`** (the frontend appends `/api/...` in every call), while the backend's `API_BASE_URL` includes `/api`. Renaming the frontend variable would touch every hook, so the difference is documented instead.
- **App root lookup.** `index.php` takes `APP_ROOT` from the environment, else from an `app-root.php` next to it, else its parent folder. The `.env` file lives in the app root, so it cannot say where the app root is.
- **No alignment migration and no time-zone conversion migration.** No database exists that was upgraded from the prototype: nothing is deployed and there is no local database volume. Every environment so far ran PHP and MySQL in UTC, so stored values are already UTC. The runner refuses a database that has tables but no `schema_migrations` and asks for `--baseline=NNN` after a `schema-diff` check.
- **`schema.sql` records all migrations.** A database created from it (local Docker, phpMyAdmin import) has nothing pending. A unit test and an integration test keep the two paths identical.
- **Release and rehearsal.** `npm run release` builds the upload folders; `docker-compose.transip.yml` serves them in the production layout, with configuration only from the `.env` file.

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
