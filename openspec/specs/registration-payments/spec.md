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

The system SHALL treat the Mollie webhook body only as a payment id, SHALL fetch the payment state from the Mollie API, and SHALL change nothing for payment ids that are not stored locally.

#### Scenario: Forged webhook

- **WHEN** a webhook arrives with a payment id that Mollie reports as open
- **THEN** the player stays `payment_pending`

#### Scenario: Unknown payment id

- **WHEN** the webhook references a payment id that Mollie knows but that is not stored locally
- **THEN** the response is 200 and nothing changes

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
