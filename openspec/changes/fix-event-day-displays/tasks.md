# Tasks

## 1. Presentation correctness

- [x] 1.1 Fix the auto-advance effect and add a unit/render test proving 3 equal slides cycle; verify in the browser over one minute
- [x] 1.2 Default new slides to `default_slide_seconds`; verify integration test
- [x] 1.3 Add `backend/php.ini` upload limits, 413 handling and a clear UI message; verify 8 MB succeeds and 12 MB returns 413

## 2. Shared poller and caching

- [x] 2.1 Implement `usePolledResource` with sequential polling, visibility slowdown, backoff+jitter and local cache; verify unit tests with fake timers
- [x] 2.2 Use it on `/presentatie` and `/toernooi`, rendering connection state and "laatst bijgewerkt"; verify offline toggle and reload-offline in the browser

## 3. API

- [x] 3.1 Single `publicTournament()` selection for all public routes; verify integration test with two editions
- [x] 3.2 ETag/If-None-Match → 304 on both public feeds with `Cache-Control: no-cache`; verify integration test and byte counts before/after recorded in `OPTIMIZATION_BACKLOG.md`
- [x] 3.3 Add a public-payload PII test (no email/phone/date_of_birth/knltb keys) for both feeds; verify it runs in `npm run test:integration`
- [x] 3.4 Update `docs/IMPLEMENTATION_STATUS.md` sections 4 and 4B to reflect the fixes

## 4. Slide updates

- [x] 4.1 Partial slide PATCH and sponsor validation; verify integration tests for both scenarios
- [x] 4.2 Leave out slides of inactive sponsors in the live feed; verify integration test
