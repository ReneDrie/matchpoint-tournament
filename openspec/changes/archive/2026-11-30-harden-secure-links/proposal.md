# Proposal: harden-secure-links

## Why

The player "send me my link" flow is broken: `POST /api/players/access-link` logs the email with message type `player_access_link`, which is not in the `email_messages.message_type` ENUM. Under MySQL strict mode the insert throws, so known emails get 500 and unknown emails get 202, which turns the endpoint into an email-enumeration oracle. On top of that, raw bearer tokens (player manage links, staff invitation links that can create an Administrator, waitlist invitations) are written in plain text to `email_messages.metadata_json`, defeating the SHA-256 token hashing. Status doc claims these flows are ✅; they are not production-safe.

## What Changes

- Add `player_access_link` (and any other used type) to the message-type ENUM via migration; add a guard test that every `sendTransactionalEmail` type exists in the schema.
- Make the access-link request indistinguishable for known and unknown emails (status, body and roughly timing), scoped to the active edition, preferring the confirmed registration.
- Stop storing live URLs/tokens in `email_messages.metadata_json`; store only non-secret identifiers. Scrub existing rows in the migration.
- Waitlist join returns the same response whether or not the email is already on the list (no position leak).
- Staff invitation email names the invited role instead of always saying "Host-account".
- Out of scope: moving mail sending to a queue (see `email-delivery-queue`), staff login timing (see `harden-staff-security`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `player-self-service`: adds an enumeration-safe access-link request requirement.
- `transactional-email`: adds a "no secrets in the message log" requirement.
- `waitlist`: join response no longer reveals existing membership or position.
- `staff-access`: invitation email states the invited role.

## Impact

`backend/public/index.php` (access-link, waitlist join, invitations, `sendTransactionalEmail`, `reconcileMolliePayment`), new migration (next free number), `backend/database/schema.sql`, `tests/integration/api.test.mjs`. Priority: P0 (production blocker).
