## ADDED Requirements

### Requirement: Refund through Mollie

An Administrator SHALL be able to refund all or part of a paid registration with a reason. The system SHALL create the refund through Mollie, track its status from Mollie, mark the player `refunded` once the refund is accepted, email the player and record an audit entry.

#### Scenario: Full refund

- **WHEN** an Administrator refunds €12.50 for a paid player
- **THEN** a Mollie refund is created, the player becomes `refunded`, a refund email is queued and an audit entry exists

#### Scenario: Refund exceeds payment

- **WHEN** a refund larger than the remaining paid amount is requested
- **THEN** the response is 422

#### Scenario: Host attempts refund

- **WHEN** a Host calls the refund endpoint
- **THEN** the response is 403
