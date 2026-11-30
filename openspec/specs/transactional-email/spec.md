# transactional-email Specification

## Purpose

Sends system emails (payment confirmation, invitations, password resets, broadcasts) through Brevo and keeps a log of every message.

## Requirements

### Requirement: Brevo delivery with logging

The system SHALL send transactional email through the Brevo API with a 10-second timeout and SHALL record every message with recipient, type and resulting status (`sent`, `queued` or `failed`).

#### Scenario: Brevo accepts the message

- **WHEN** Brevo returns a message id
- **THEN** the message is logged as `sent`

#### Scenario: Brevo returns no message id

- **WHEN** the Brevo response has no message id
- **THEN** the message is logged as `failed`

### Requirement: Local queue without API key

When no Brevo key (or a placeholder key) is configured, the system SHALL NOT call Brevo and SHALL log the message as `queued`.

#### Scenario: Local development

- **WHEN** `BREVO_API_KEY` is empty
- **THEN** the message is stored as `queued` and the calling flow still succeeds

### Requirement: No secrets in the message log

The message log SHALL NOT store raw tokens or URLs containing tokens (manage links, staff invitation links, password reset links, waitlist invitations, payment status links); it SHALL store only non-secret identifiers such as player, invitation or waitlist ids.

#### Scenario: Staff invitation logged

- **WHEN** a staff invitation email is sent
- **THEN** the logged metadata contains the invitation id but no token or accept URL

### Requirement: Every message type is storable

Every message type the system sends SHALL be accepted by the message log, so that logging can never fail a user-facing flow.

#### Scenario: New message type added

- **WHEN** the automated schema check runs
- **THEN** every message type used in code exists in the message log schema
