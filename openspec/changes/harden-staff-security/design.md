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
