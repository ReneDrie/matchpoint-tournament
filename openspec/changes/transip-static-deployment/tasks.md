# Tasks

## 1. Frontend static export

- [x] 1.1 Spike: enable `output: 'export'` with `basePath=/tournament` in vinext; verify `out/` contains HTML for every README route, or record the decision to switch to Next.js static export in design.md
- [x] 1.2 Move token reading to client components (`useSearchParams`) on the four token pages; verify each page with a query token in a static preview (`npx serve`)
- [x] 1.3 Prefix logo/favicon/public assets with the base path; verify no request goes to `/mpt-logo.svg` under `/tournament`
- [x] 1.4 Fail the production build without `NEXT_PUBLIC_API_URL`; verify the build error
- [x] 1.5 Add frontend `.htaccess` (deep-link fallback per route, immutable caching for hashed assets, security headers); verify with Apache in Docker
- [x] 1.6 Remove the Cloudflare/drizzle/starter scaffolding and unused deps; verify `npm run check` and `npm test` still pass
- [x] 1.7 Rework `tests/rendered-html.test.mjs` to test the static export instead of the Worker; verify it passes

## 2. Backend layout and hardening

- [x] 2.1 Introduce `APP_ROOT`, `.env` loader and separate public/API/uploads base URLs; verify Mollie redirect, webhook and upload URLs in an integration test
- [x] 2.2 Add `backend/php.ini` (`display_errors=0`, upload limits) and `.user.ini` template; verify a forced warning does not reach the JSON body
- [x] 2.3 Add security headers to the API; verify with `curl -I`
- [x] 2.4 UTC everywhere: PHP default timezone and MySQL session time zone (no conversion migration: existing data is already UTC, see design.md); verify a 29/31-minute link expiry test
- [x] 2.5 Commit `composer.lock`; verify `composer install --no-dev` reproduces vendor

## 3. Migrations

- [x] 3.1 Add `schema_migrations` table and `bin/migrate.php`; verify re-run is a no-op
- [x] 3.2 Add baseline handling and `--baseline` for databases without bookkeeping (no alignment migration: no prototype database exists, see design.md); verify `bin/schema-diff.php` reports no differences between a migrated DB and `schema.sql`

## 4. Documentation

- [x] 4.1 Write `docs/DEPLOYMENT_TRANSIP.md` (layout, env, build, upload, migrate, cron, rollback) and update README "Production direction"; verified against the local rehearsal stack (`docker-compose.transip.yml`)
- [ ] 4.3 Follow `docs/DEPLOYMENT_TRANSIP.md` on the TransIP staging account and resolve its "Nog te bevestigen" list (needs the TransIP account details)
- [x] 4.2 Update `docs/IMPLEMENTATION_STATUS.md` section 5 (staging/production config)
