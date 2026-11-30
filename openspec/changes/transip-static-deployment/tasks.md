# Tasks

## 1. Frontend static export

- [ ] 1.1 Spike: enable `output: 'export'` with `basePath=/tournament` in vinext; verify `out/` contains HTML for every README route, or record the decision to switch to Next.js static export in design.md
- [ ] 1.2 Move token reading to client components (`useSearchParams`) on the four token pages; verify each page with a query token in a static preview (`npx serve`)
- [ ] 1.3 Prefix logo/favicon/public assets with the base path; verify no request goes to `/mpt-logo.svg` under `/tournament`
- [ ] 1.4 Fail the production build without `NEXT_PUBLIC_API_URL`; verify the build error
- [ ] 1.5 Add frontend `.htaccess` (deep-link fallback per route, immutable caching for hashed assets, security headers); verify with Apache in Docker
- [ ] 1.6 Remove the Cloudflare/drizzle/starter scaffolding and unused deps; verify `npm run check` and `npm test` still pass
- [ ] 1.7 Rework `tests/rendered-html.test.mjs` to test the static export instead of the Worker; verify it passes

## 2. Backend layout and hardening

- [ ] 2.1 Introduce `APP_ROOT`, `.env` loader and separate public/API/uploads base URLs; verify Mollie redirect, webhook and upload URLs in an integration test
- [ ] 2.2 Add `backend/php.ini` (`display_errors=0`, upload limits) and `.user.ini` template; verify a forced warning does not reach the JSON body
- [ ] 2.3 Add security headers to the API; verify with `curl -I`
- [ ] 2.4 UTC everywhere: PHP default timezone and MySQL session time zone, plus conversion migration; verify a 29/31-minute link expiry test
- [ ] 2.5 Commit `composer.lock`; verify `composer install --no-dev` reproduces vendor

## 3. Migrations

- [ ] 3.1 Add `schema_migrations` table and `bin/migrate.php`; verify re-run is a no-op
- [ ] 3.2 Add baseline handling and the alignment migration with orphan preflight; verify `bin/schema-diff.php` reports no differences between a migrated DB and `schema.sql`

## 4. Documentation

- [ ] 4.1 Write `docs/DEPLOYMENT_TRANSIP.md` (layout, env, build, upload, migrate, cron, rollback) and update README "Production direction"; verify by following it on the staging account
- [ ] 4.2 Update `docs/IMPLEMENTATION_STATUS.md` section 5 (staging/production config)
