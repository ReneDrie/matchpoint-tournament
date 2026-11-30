## ADDED Requirements

### Requirement: Payment created outside the reservation transaction

The system SHALL commit the seat reservation before calling Mollie, use a stable idempotency key per payment attempt, and on provider failure release the reservation and respond 502 without leaving an unpaid orphan.

#### Scenario: Mollie unavailable

- **WHEN** creating the Mollie payment fails
- **THEN** the response is 502, the reservation is released and the seat counts as free again

### Requirement: iDEAL checkout

The system SHALL request iDEAL as payment method. Mollie offers no way to limit a checkout to the 15-minute reservation, so a payment that arrives after the reservation SHALL be handled by the late-payment rule.

#### Scenario: Checkout created

- **WHEN** a payment is created
- **THEN** Mollie receives `method=ideal` and an idempotency key

### Requirement: Exactly-once confirmation

Confirmation of a paid payment SHALL happen under a lock on the payment record so that concurrent webhook and status calls confirm the player, send the confirmation email and write the audit entry exactly once.

#### Scenario: Webhook and status poll race

- **WHEN** the webhook and a status poll process the same paid payment concurrently
- **THEN** exactly one confirmation email and one `payment.paid` audit entry exist and the emailed link works

### Requirement: Late payment handling

When a payment is reported paid after its reservation has expired, the system SHALL confirm the player only if a public seat is free; otherwise it SHALL mark the registration `refund_required`, notify Administrators and not confirm the player.

#### Scenario: Paid after seat resold

- **GIVEN** the reservation expired and the edition is full
- **WHEN** Mollie reports the payment paid
- **THEN** the player is `refund_required`, not `confirmed`, and appears in the CRM refund list

### Requirement: Abandoned checkouts expire

A `payment_pending` registration whose reservation has expired and whose payment is expired, canceled or failed SHALL become `expired` and SHALL NOT receive broadcasts or manage links.

#### Scenario: Visitor closes checkout

- **WHEN** the reservation lapses and Mollie reports the payment expired
- **THEN** the registration status is `expired`

### Requirement: Stored status first

The status endpoint SHALL return the stored payment state and SHALL only query Mollie when the payment is still open and at least 30 seconds old. The confirmation page SHALL poll with increasing intervals up to 30 seconds, pause in hidden tabs and offer a manual refresh.

#### Scenario: Rapid polling

- **WHEN** the status endpoint is called 10 times within 30 seconds for an open payment
- **THEN** Mollie is queried at most once

## MODIFIED Requirements

### Requirement: Webhook verification

The system SHALL treat the Mollie webhook body only as a payment id. It SHALL look the id up locally first and acknowledge unknown ids with 200 without calling Mollie. For known ids it SHALL fetch the payment state from the Mollie API.

#### Scenario: Forged webhook

- **WHEN** a webhook arrives with a payment id that Mollie reports as open
- **THEN** the player stays `payment_pending`

#### Scenario: Unknown payment id

- **WHEN** the webhook references a payment id not stored locally
- **THEN** the response is 200, nothing changes and no request is made to Mollie
