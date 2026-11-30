# Design: harden-staff-security

## Context

- `RateLimiter::check($db, $scope, $identifier)` hashes the scope and identifier.
- The SVG check is a set of regexes in the upload route.
- Uploads are served directly by Apache from `backend/public/uploads/`.

## Goals / Non-Goals

**Goals:**

- Close the confirmed issues with small, testable changes.

**Non-Goals:**

- 2FA.
- A WAF.
- Moving uploads to another origin. Recommended later, but the hosting is a single domain.

## Decisions

- **SVG sanitising: DOMDocument with an allowlist instead of a denylist.**
  - Load with `LIBXML_NONET`, and without `LIBXML_NOENT`, so entities are not expanded.
  - Reject any node whose local name is not in the allowlist, ignoring namespace prefixes.
  - Reject attributes starting with `on`.
  - Check `href`/`xlink:href`/`style` after `html_entity_decode`.
  - Write the re-serialised DOM to disk, not the original bytes.
  - We rejected adding a third-party sanitiser because it would add a Composer dependency with no lock file. Revisit once `composer.lock` exists.
- **Safe serving.** Add `backend/public/uploads/.htaccess` that sets `nosniff`, a sandbox CSP, and `Content-Disposition: inline`. The same file goes into the TransIP layout.
- **Dummy hash.** A precomputed bcrypt hash of a random string is verified for unknown or inactive users.
- **Reset per-email limit.** The limiter gets a `soft` mode that returns false instead of sending a 429.
- **Last-admin guard.** `SELECT COUNT(*) … WHERE role='administrator' AND is_active=1 FOR UPDATE` inside the transaction.

## Risks / Trade-offs

- [The allowlist may reject some legitimate logos with exotic features] → The error message names the offending element. The Administrator can re-export the logo as a plain SVG.
- [Existing uploaded logos were never sanitised] → A CLI script re-validates the existing files and lists the failures.

## Decisions taken during implementation

- **Rate limiter.** One `INSERT … ON DUPLICATE KEY UPDATE` counts the attempt and decides on window reset and block in the same statement. The count is read back afterwards. `RateLimiter::allow()` is the soft mode (counts, returns a bool); `check()` answers 429. Keys are trimmed and lowercased inside the limiter.
- **Login limits.** Three limits: IP plus address (8 per 15 minutes), account (20 per hour), and IP (50 per hour). A successful login clears the first two, not the per-IP one.
- **Trusted proxies.** `TRUSTED_PROXIES` (comma-separated IPs, empty by default). Only when the connection comes from one of those IPs is the right-most non-proxy `X-Forwarded-For` entry used. The same `Http::ip()` feeds rate limiting and the audit log.
- **Token checks.** One shared scope `staff-token-check` (20 per 15 minutes per IP) covers `GET /auth/password-reset`, `POST /auth/password-reset/complete` and `POST /auth/invitations/accept`. The older, stricter per-route limits stay.
- **Staff lifecycle.**
  - The endpoints are `DELETE /api/admin/staff/{id}/sessions` and `DELETE /api/admin/staff/invitations/{id}`.
  - `PATCH` refuses a non-boolean `is_active` with 422, so the string `"false"` is refused too.
  - Self-deactivation is refused before the transaction. The last-admin guard locks every active Administrator row.
  - The staff list now returns `active_sessions`. The accounts screen shows Administrators and Hosts together.
- **SVG sanitiser (`Matchpoint\SvgSanitizer`).**
  - Unknown elements are refused, naming the element. Unknown attributes are dropped silently, because editors add many harmless ones.
  - Editor metadata (`<metadata>`, Inkscape, Sodipodi, Illustrator and Sketch namespaces) and comments are removed.
  - `href` may only point to `#id`. `<image>` may also hold an embedded PNG, JPEG, GIF or WebP data URL.
  - CSS may only use `url(#id)` and no `@import`, after decoding entities and CSS escapes.
  - Processing instructions such as `xml-stylesheet` are refused.
- **Upload headers.** `backend/public/uploads/.htaccess` sets `nosniff`, a CSP (`default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox`) and `Content-Disposition: inline`, and denies script extensions. The release copies it to `api/uploads/`. The Docker image now gives `www-data` write access to `public/uploads`.
- **CSV.** `Matchpoint\Csv::safeCell` neutralises cells. Phone numbers starting with `+` therefore get a leading quote in CSV; XLSX is unchanged, since it stores typed text cells. The audit entry is `players.exported` with `{format, filters: {tournament_id}, rows}`. The export has no other filters yet.
- **Secure cookie test.** `Auth::cookieOptions()` is unit-tested with `APP_ENV=staging`, `production` and unset, not through an HTTP response. The integration stack runs over plain HTTP as `testing`.
- **Host payload.** Hosts get `id`, `player_number`, `name`, `phone`, `registration_status` and `checked_in_at`. The frontend type `ListedPlayer` makes the other fields optional. The participant table hides the KNLTB and entrance-song columns when they are absent.
