# waitlist Specification

## Purpose

Collects interest once public seats are full and lets Administrators invite waitlisted people into a held seat through a secure, time-limited link.

## Requirements

### Requirement: Join the waitlist

The system SHALL let a visitor join the waitlist of the active edition with name and valid email only while no public seat is free and the registration deadline has not passed. New entries receive the next waitlist position. The response SHALL be identical whether the email was new or already waiting/invited, and SHALL NOT reveal the waitlist position.

#### Scenario: Seats still available

- **WHEN** a visitor tries to join while public seats are free
- **THEN** the response is 409

#### Scenario: New entry

- **WHEN** a new email joins a full edition before the deadline
- **THEN** the response is 202 `{joined:true}` and the entry gets the next position

#### Scenario: Existing entry

- **WHEN** an email that is already waiting joins again
- **THEN** the response is the same 202 `{joined:true}` and the entry is unchanged

### Requirement: Waitlist abuse protection

The system SHALL apply a honeypot and a rate limit of 8 joins per 30 minutes per client IP.

#### Scenario: Ninth join

- **WHEN** an IP submits a ninth join within 30 minutes
- **THEN** the response is 429

### Requirement: Administrator invitation

An Administrator SHALL be able to invite a `waiting`, `expired` or `invited` entry when a public seat is free. The invitation SHALL hold a seat for 48 hours, store only a SHA-256 hash of the token, and email a link to `/inschrijven?uitnodiging=<token>`.

#### Scenario: No free seat

- **WHEN** an Administrator invites while no public seat is free
- **THEN** the response is 409

#### Scenario: Host attempts invite

- **WHEN** a Host calls the invite endpoint
- **THEN** the response is 403

### Requirement: Invitation redemption

The system SHALL accept a registration with an invitation token only when the invitation is `invited`, unexpired and matches the registering email; otherwise it SHALL respond 410.

#### Scenario: Token used with other email

- **WHEN** an invitation token is submitted with a different email
- **THEN** the response is 410

### Requirement: Remove waitlist entry

An Administrator SHALL be able to remove a waitlist entry that is not yet registered; removal clears any invitation token.

#### Scenario: Remove registered entry

- **WHEN** an Administrator removes an entry that already registered
- **THEN** the response is 404 and the entry is unchanged

### Requirement: Concurrent waitlist joins

Simultaneous waitlist joins SHALL each receive a distinct position and SHALL never fail with a server error.

#### Scenario: Two joins at once

- **WHEN** two different emails join the waitlist at the same moment
- **THEN** both are accepted with consecutive positions
