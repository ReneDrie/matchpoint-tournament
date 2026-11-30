# Proposal: harden-staff-security

## Why

The 2026-11-27 audit found several confirmed security gaps in the back office.

- **Login rate limit can be bypassed.** The login rate-limit key uses the untrimmed email while the account lookup trims it. Adding spaces gives an attacker unlimited guesses.
- **Login timing reveals which accounts exist.** Unknown emails skip `password_verify`.
- **Staff can be locked out of password reset.** Anyone can spend a staff member's 3-per-30-min email-keyed reset limit.
- **SVG logos can carry script.** The logo filter is a regex denylist that namespaced `<svg:script>` and entity-encoded `javascript&#58;` slip past. Logos are served from the API origin that holds the session cookie, so a sponsor-supplied logo can run admin actions.
- **CSV export allows formula injection.** It writes raw cells, so a registrant named `=HYPERLINK(...)` executes in Excel.
- **A request with no `is_active` field deactivates a Host.** `PATCH /api/admin/staff/{id}` defaults the field to false.
- **Administrators cannot be deactivated at all.**
- **The session cookie lacks `Secure` on staging.** It is only `Secure` when `APP_ENV` is exactly `production`.
- **Exports are not audited.** Bulk personal-data exports leave no audit entry.
- **Failed logins can log passwords.** `auth.login_failed` stores whatever was typed in the email field.

## What Changes

- **Login:**
  - Normalise the email before rate limiting.
  - Add a per-account limit and a per-IP global limit.
  - Run a dummy `password_verify` for unknown accounts.
- **Password reset:** Reset request limits must not block the real owner. Keep per-IP limiting, make the per-email limit silently drop extra mails instead of erroring, and keep the response constant.
- **Administrator lifecycle:**
  - Administrators can deactivate other Administrators. Self-deactivation is refused, and the last active Administrator is protected.
  - Sessions can be revoked without deactivating the account.
  - Pending invitations can be revoked.
- **Staff PATCH:** `PATCH /staff/{id}` requires an explicit boolean `is_active`.
- **Session cookie:** `Secure` is set for every environment except `local` and `testing`.
- **SVG logos:**
  - Parse with DOM and keep only allowlisted elements and attributes. Any external or `javascript:` reference, after entity decoding, is rejected.
  - Serve uploads with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`.
- **CSV export:** Neutralise cells starting with `= + - @ \t \r` in CSV.
- **Audit log:**
  - Audit player exports.
  - Never log the raw typed login identifier unless it is a syntactically valid email.
- **Rate limiter:** counts atomically, ignores spoofed forwarding headers, and also covers token checks.
- **Sessions:** the last-seen time is written at most once per 5 minutes (backlog P0 #3), and a password change is confirmed by email.
- **Host data:** Hosts get only the participant fields they need on event day.
- Out of scope: global security headers and the hosting layout (see `transip-static-deployment`) and 2FA.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `staff-access`:
  - login rate limiting gets normalised keys and per-account limits, and reset limits get anti-lockout;
  - Administrator lifecycle, session and invitation revocation;
  - the Secure cookie.
- `sponsors`: SVG logo upload becomes allowlist sanitisation plus safe serving.
- `player-crm`: export is safe against formula injection and audited; Hosts receive a reduced participant payload.
- `audit-log`: no credential leakage in failed-login entries.

## Impact

- `backend/src/Auth.php`
- `backend/src/RateLimiter.php`
- Staff, sponsor-logo and export routes in `backend/public/index.php`
- `backend/public/uploads/.htaccess` (headers)
- `StaffAccounts` UI
- Integration tests

Priority: P0 (security review prerequisite).
