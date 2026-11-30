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

The system SHALL limit staff login attempts to 8 per 15 minutes per client IP and email, and password reset requests to 5 per 30 minutes per IP and 3 per 30 minutes per email.

#### Scenario: Ninth login attempt

- **WHEN** a ninth login attempt is made within 15 minutes for the same IP and email
- **THEN** the response is 429
