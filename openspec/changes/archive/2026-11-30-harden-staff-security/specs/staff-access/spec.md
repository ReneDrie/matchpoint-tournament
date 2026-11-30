## MODIFIED Requirements

### Requirement: Login rate limiting

The system SHALL limit staff login attempts to 8 per 15 minutes per client IP and normalised (trimmed, lowercased) email, 20 per hour per account across all IPs, and 50 per hour per IP across all accounts. Password reset requests SHALL be limited to 5 per 30 minutes per IP; beyond 3 per 30 minutes per email the system SHALL still respond 202 but send no further email, so an attacker cannot block the real owner's next window.

#### Scenario: Ninth login attempt

- **WHEN** a ninth login attempt is made within 15 minutes for the same IP and email
- **THEN** the response is 429

#### Scenario: Whitespace variants

- **WHEN** an attacker sends `" admin@x.nl"`, `"admin@x.nl "` and `"ADMIN@x.nl"` as separate attempts
- **THEN** all attempts count towards the same limit

#### Scenario: Unknown account timing

- **WHEN** a login is attempted for an unknown email
- **THEN** the server still performs a password hash verification before responding 401

## ADDED Requirements

### Requirement: Administrator lifecycle

An Administrator SHALL be able to deactivate and reactivate other Administrators and Hosts, revoke a user's sessions without deactivating them, and revoke pending invitations. The system SHALL refuse self-deactivation and deactivation of the last active Administrator with 409. The activation request SHALL require an explicit boolean `is_active`.

#### Scenario: Last Administrator

- **WHEN** the only active Administrator is deactivated
- **THEN** the response is 409

#### Scenario: Missing is_active

- **WHEN** `PATCH /api/admin/staff/{id}` is sent with an empty body
- **THEN** the response is 422 and the account is unchanged

#### Scenario: Revoke sessions only

- **WHEN** an Administrator revokes a Host's sessions
- **THEN** the Host must log in again but the account stays active

#### Scenario: Host tries to revoke

- **WHEN** a Host calls the session-revoke or invitation-revoke endpoint
- **THEN** the response is 403 and nothing is revoked

#### Scenario: Revoked invitation

- **WHEN** an Administrator revokes a pending invitation
- **THEN** accepting it with its link returns 410

### Requirement: Secure session cookie outside local

The session cookie SHALL carry the `Secure` flag in every environment except `local` and `testing`.

#### Scenario: Staging

- **WHEN** `APP_ENV=staging`
- **THEN** the session cookie is `Secure`

### Requirement: Reliable rate limiting

Rate limits SHALL count atomically, so parallel requests cannot exceed a limit. The client IP SHALL be taken from the connection, or from a forwarding header only when the request comes from a configured trusted proxy. Checking a password-reset or invitation token SHALL be limited to 20 per 15 minutes per IP.

#### Scenario: Parallel burst

- **WHEN** 20 login attempts for one account arrive at the same moment
- **THEN** at most 8 are evaluated and the rest receive 429

#### Scenario: Spoofed forwarding header

- **WHEN** a request without a trusted proxy sends `X-Forwarded-For`
- **THEN** the header is ignored for rate limiting and audit

### Requirement: Password change notification

The system SHALL email a staff member when their password is changed through a reset.

#### Scenario: Reset completed

- **WHEN** a password reset completes
- **THEN** the account's email address receives a notification without any link or token

### Requirement: Throttled session activity

The system SHALL update a session's last-seen time at most once per 5 minutes, without delaying session expiry or revocation.

#### Scenario: Ten requests in a minute

- **WHEN** a staff member makes 10 requests within one minute
- **THEN** the session's last-seen time is written at most once
