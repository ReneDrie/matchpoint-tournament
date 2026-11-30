# staff-access Specification

## Purpose

Authenticates Administrator and Host staff accounts, protects their sessions and enforces what each role may do.

## Requirements

### Requirement: Staff login and sessions

Staff SHALL log in with email and password and receive a 12-hour session in an HttpOnly, SameSite=Lax cookie; only a hash of the session token SHALL be stored. Failed logins SHALL return the same 401 regardless of whether the account exists, is inactive or the password is wrong.

#### Scenario: Wrong password

- **WHEN** a staff member logs in with a wrong password
- **THEN** the response is 401 with the generic message

#### Scenario: Session older than 12 hours

- **WHEN** a request uses a session created more than 12 hours ago
- **THEN** the response is 401

### Requirement: CSRF protection

Every mutating staff endpoint SHALL require the session's CSRF token in the `X-CSRF-Token` header.

#### Scenario: Missing CSRF header

- **WHEN** an authenticated Administrator posts without `X-CSRF-Token`
- **THEN** the response is 403 and nothing changes

### Requirement: Role-based access

Hosts SHALL only access the player list, check-in, matches, winner entry and reading the schedule; every other staff endpoint SHALL be Administrator-only and respond 403 to a Host.

#### Scenario: Host opens settings

- **WHEN** a Host calls `PATCH /api/admin/tournaments/{id}`
- **THEN** the response is 403

### Requirement: Staff invitations

An Administrator SHALL be able to invite a Host from the staff screen, and an Administrator or Host through the API, by email with a 24-hour, single-use, hashed token. Accepting SHALL require a password of at least 12 characters.

#### Scenario: Invite existing account

- **WHEN** an invitation is sent to an email that already has an account
- **THEN** the response is 409

### Requirement: Host account management

An Administrator SHALL be able to deactivate and reactivate Host accounts; deactivation SHALL immediately revoke all sessions of that Host.

#### Scenario: Deactivated Host

- **WHEN** a Host is deactivated
- **THEN** their next request responds 401

### Requirement: Staff password reset

A password reset request SHALL always respond 202 with the same body; active accounts receive a 30-minute single-use link, and completing a reset SHALL require 12+ characters and revoke all sessions of that user.

#### Scenario: Unknown email

- **WHEN** a reset is requested for an unknown email
- **THEN** the response is 202 and no email is sent

#### Scenario: Reset completed

- **WHEN** a valid reset is completed
- **THEN** all existing sessions of that user stop working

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

### Requirement: Invitation email states the role

The staff invitation email SHALL name the role being granted (Administrator or Host).

#### Scenario: Administrator invited

- **WHEN** an Administrator invites another Administrator
- **THEN** the email says it is an Administrator account

### Requirement: Invite either role from the staff screen

The staff screen SHALL let an Administrator choose whether an invitation is for an Administrator or a Host.

#### Scenario: Invite an Administrator

- **WHEN** an Administrator picks the Administrator role and sends the invitation
- **THEN** the accepted account is an Administrator

#### Scenario: Host sends an invitation

- **WHEN** a Host calls the invitation endpoint
- **THEN** the response is 403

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
