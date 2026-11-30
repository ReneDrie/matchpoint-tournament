# Design: harden-secure-links

## Context

See proposal.md. Tokens are already generated with 32 random bytes and stored hashed in their own tables; only the email log leaks them. `sendTransactionalEmail()` takes a metadata array that is JSON-encoded as-is.

## Goals / Non-Goals

**Goals:** fix the 500, remove the enumeration oracle, remove plaintext tokens at rest.
**Non-Goals:** constant-time email sending (deferred to the queue change, which removes the Brevo round-trip from the request).

## Decisions

- **ENUM vs VARCHAR for `message_type`**: switch to `VARCHAR(40)` with an app-level allowlist constant. ENUM drift caused this bug; an allowlist checked by a test is harder to forget. Alternative (extend ENUM) is simpler but repeats the trap.
- **Metadata scrubbing**: `sendTransactionalEmail()` rejects metadata keys ending in `_url` or `token` (throws in dev/testing, strips in production). Migration rewrites existing rows with `JSON_REMOVE` on `manage_url`, `accept_url`, `invite_url`, `reset_url`.
- **Access-link response**: wrap the whole lookup+send in try/catch and always return 202; log failures to the error log, never to the client.
- **Waitlist join**: return 202 for both new and existing entries; position is only shown to Administrators.

## Risks / Trade-offs

- [Timing still differs while sending is synchronous] → resolved by `email-delivery-queue`, which only enqueues inside the request.
- [Frontend shows waitlist position today] → update `WaitlistForm` copy to a generic confirmation.

## Migration Plan

Migration (next free number) alters the column and scrubs metadata; reversible by restoring from backup only (data is deliberately destroyed).
