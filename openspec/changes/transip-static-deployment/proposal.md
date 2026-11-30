# Proposal: transip-static-deployment

## Why

The plan and README say the frontend is published as static files under `/tournament` on TransIP (Apache/PHP), and the status doc marks "TransIP-richting gedocumenteerd" ✅. The current build does not produce that.

**The frontend build is not a static site.**

- The project is still the vinext + Cloudflare Worker starter.
- `dist/` contains a Worker and hashed assets, but no HTML at all.
- `output: 'export'` is not set.
- Four token pages read `searchParams` on the server.
- The logo and favicon ignore the base path.
- No `.htaccess` exists for deep links.
- `NEXT_PUBLIC_API_URL` silently falls back to `http://localhost:8080`.

**The backend is not ready for shared hosting.**

- If `backend/` is the web root, `.htaccess` exposes `schema.sql`, `vendor/`, `bin/` and any `.env`.
- One `APP_URL` cannot serve both `/uploads` and `/api` correctly.
- No `php.ini` exists, so `display_errors` is on.
- There are no security headers.
- There is no `composer.lock`.
- PHP and MySQL time zones are not aligned, while expiry is written by one and compared by the other.

**Migrations cannot rebuild the schema.**

- Migrations start at `002`.
- Applying them does not reproduce `schema.sql`: it misses FKs, unique player numbers and indexes.

## What Changes

- **Static frontend export.**
  - Configure a static export with `basePath=/tournament` from `NEXT_PUBLIC_BASE_PATH`.
  - Read token query parameters on the client.
  - Prefix all public assets with the base path.
  - Fail the production build when `NEXT_PUBLIC_API_URL` is missing.
  - Add an Apache `.htaccess` for deep-link fallback and long-lived caching of hashed assets.
- **Backend layout.**
  - Only `backend/public` is web-exposed, at `/tournament/api`.
  - Introduce separate `PUBLIC_APP_URL`, `API_BASE_URL` and `UPLOADS_BASE_URL`.
- **Server hardening.**
  - Add a production `php.ini`/`.user.ini` with `display_errors=0`, upload limits and `date.timezone=UTC`.
  - Set MySQL session `time_zone` on connect.
  - Send security headers: HSTS, nosniff, `frame-ancestors 'none'` and Referrer-Policy.
- **Reproducible dependencies.** Commit `composer.lock`.
- **Database migrations.**
  - Add a `001_baseline.sql`, a `schema_migrations` table and a `bin/migrate.php` runner.
  - Refuse databases without migration bookkeeping until they are checked and baselined (no prototype database exists, so no alignment migration is needed; see design.md).
  - Add a CI-able schema diff check.
- **Remove unused starter scaffolding:** drizzle, `db/`, `examples/d1`, `worker/`, `.openai/`, `app/chatgpt-auth.ts`, the Cloudflare plugin.
- **Deployment docs.** Write `docs/DEPLOYMENT_TRANSIP.md` with build, upload, environment, cron and rollback steps.
- **Out of scope:** CI pipeline and backups (see `production-operations`).

## Capabilities

### New Capabilities

- `hosting`: deployability and runtime hardening on TransIP. Covers static routes under the base path, the exposed surface, security headers, error disclosure, time handling and schema upgrades.

### Modified Capabilities

None.

## Impact

`next.config.ts`, `package.json`, `vite.config.ts`, `app/**/page.tsx` token pages, `Brand.tsx`, `layout.tsx`, `app/components/shared/config.ts`, `backend/public/index.php` headers and URL helpers, `backend/src/Database.php`, `backend/Dockerfile`, new `backend/php.ini`, `backend/composer.lock`, `backend/database/migrations/`, `backend/bin/migrate.php`, docs. Priority: P0 (no production without it).
