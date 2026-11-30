## MODIFIED Requirements

### Requirement: Local queue without API key

User-facing requests SHALL only enqueue emails after their database transaction commits. A scheduled worker SHALL deliver queued emails through Brevo, or leave them queued when no Brevo key is configured, without the triggering flow ever waiting on Brevo.

#### Scenario: Local development

- **WHEN** `BREVO_API_KEY` is empty
- **THEN** the message stays `queued`, the calling flow succeeds, and the worker sends it once a key is configured

#### Scenario: Request latency

- **WHEN** a payment confirmation is triggered
- **THEN** the webhook responds without waiting for Brevo

## ADDED Requirements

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
