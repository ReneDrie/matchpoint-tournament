# Tasks

## 1. Authentication

- [x] 1.1 Normalise login limiter key, add per-account and per-IP limits, dummy hash; verify integration tests for whitespace variants and 429s
- [x] 1.2 Soft per-email reset limit; verify a test that a 4th request returns 202 without mail and the owner can reset after the window
- [x] 1.3 Secure cookie for all non-local/testing envs; verify `Set-Cookie` in a test with `APP_ENV=staging`

## 2. Staff lifecycle

- [x] 2.1 Allow Administrator deactivation with self/last-admin guards and required `is_active`; verify integration tests
- [x] 2.2 Add session-revoke and invitation-revoke endpoints plus StaffAccounts UI; verify tests and browser check

## 3. Uploads and exports

- [x] 3.1 DOM allowlist SVG sanitiser storing re-serialised output; verify a PHP test corpus including namespaced script, entity-encoded javascript, `@import` and a valid logo
- [x] 3.2 Add `uploads/.htaccess` headers; verify with `curl -I` against the Docker API
- [x] 3.3 CLI `bin/revalidate-logos.php` for existing files; verify it reports a planted unsafe file
- [x] 3.4 CSV formula neutralisation and export audit entries; verify a test exporting a malicious name

## 4. Audit hygiene

- [x] 4.1 Store failed-login identifier only when it is a valid email; verify test
- [x] 4.2 Update `docs/IMPLEMENTATION_STATUS.md` (section 5 "Securityreview" partial) and README endpoint list

## 5. Limiter, sessions and data minimisation

- [x] 5.1 Atomic rate-limit counting (single upsert) and trusted-proxy IP handling; verify a parallel-burst test and a spoofed-header test
- [x] 5.2 Limit password-reset and invitation token checks; verify a 429 test
- [x] 5.3 Password-changed notification email; verify the queued message in a test
- [x] 5.4 Write `last_seen_at` at most once per 5 minutes; verify by counting writes in a test and that revocation still takes effect immediately
- [x] 5.5 Return the reduced participant payload to Hosts and adapt the Host UI; verify an integration test on the response keys
