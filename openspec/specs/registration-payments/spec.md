# registration-payments Specification

## Purpose

Takes the registration fee through Mollie hosted checkout and confirms a player only after Mollie reports the payment as paid.

## Requirements

### Requirement: Checkout reservation

On a valid registration the system SHALL create a `payment_pending` player holding a seat for 15 minutes, create a Mollie payment for the edition fee, and respond 201 with the hosted `checkout_url`.

#### Scenario: Successful registration

- **WHEN** a valid registration is submitted while seats are available
- **THEN** a pending player with a 15-minute reservation and a payment record exist, and the response contains `checkout_url`

#### Scenario: Reservation expires

- **WHEN** 15 minutes pass without payment
- **THEN** the seat no longer counts as occupied for public capacity

### Requirement: Webhook verification

The system SHALL treat the Mollie webhook body only as a payment id. It SHALL look the id up locally first and acknowledge unknown ids with 200 without calling Mollie. For known ids it SHALL fetch the payment state from the Mollie API.

#### Scenario: Forged webhook

- **WHEN** a webhook arrives with a payment id that Mollie reports as open
- **THEN** the player stays `payment_pending`

#### Scenario: Unknown payment id

- **WHEN** the webhook references a payment id not stored locally
- **THEN** the response is 200, nothing changes and no request is made to Mollie

### Requirement: Idempotent confirmation

On the first transition to paid the system SHALL confirm the player, release the reservation, send one payment confirmation email with a secure self-service link, and write a `payment.paid` audit entry. Repeated notifications for an already-paid payment SHALL have no further effect.

#### Scenario: Webhook delivered twice

- **WHEN** Mollie sends the same paid webhook twice in sequence
- **THEN** exactly one confirmation email and one audit entry exist

### Requirement: Payment status page

The system SHALL provide `/inschrijven/bevestiging?token=…` where the registrant sees the current payment and registration status using a 64-character retry token valid for 24 hours. Unknown or expired tokens SHALL return 410 and malformed tokens 422.

#### Scenario: Expired status token

- **WHEN** the status endpoint is called with a token older than 24 hours
- **THEN** the response is 410

#### Scenario: Payment still open

- **WHEN** the payment status is `open` or `pending`
- **THEN** the page keeps refreshing the status until it becomes final

### Requirement: Test payment provider isolation

The system SHALL only allow the fake payment provider when `APP_ENV=testing`.

#### Scenario: Fake provider in production

- **WHEN** `APP_ENV` is not `testing`
- **THEN** the fake provider cannot be selected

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
