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

User-facing requests SHALL only enqueue emails after their database transaction commits. A scheduled worker SHALL deliver queued emails through Brevo, or leave them queued when no Brevo key is configured, without the triggering flow ever waiting on Brevo.

#### Scenario: Local development

- **WHEN** `BREVO_API_KEY` is empty
- **THEN** the message stays `queued`, the calling flow succeeds, and the worker sends it once a key is configured

#### Scenario: Request latency

- **WHEN** a payment confirmation is triggered
- **THEN** the webhook responds without waiting for Brevo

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

### Requirement: Retries with backoff

Failed deliveries SHALL be retried with exponential backoff up to 5 attempts and then marked `failed`, with connect and total timeouts on every provider call.

#### Scenario: Brevo outage

- **WHEN** Brevo returns 503 for 10 minutes
- **THEN** affected messages are retried and sent after recovery without duplicates

### Requirement: Daily summary

When a summary address is configured for the active edition, the system SHALL send one summary email per day at the configured time with the day's new registrations, payments, cancellations, waitlist joins and failed emails, as counts only.

#### Scenario: Summary at 18:00

- **GIVEN** the summary time is 18:00 and an address is set
- **WHEN** the worker runs at 18:02
- **THEN** exactly one summary for that day is sent

#### Scenario: No address

- **WHEN** no summary address is configured
- **THEN** no summary is sent
