## MODIFIED Requirements

### Requirement: Edit participant and status

An Administrator SHALL be able to edit participant details and set status to `payment_pending`, `confirmed` or `cancelled`. The statuses `refunded`, `expired` and `refund_required` SHALL only be set by the system: `refunded` by a refund processed through the payment provider, the other two by the payment rules.

#### Scenario: Host edits a participant

- **WHEN** a Host calls the participant PATCH endpoint
- **THEN** the response is 403

#### Scenario: Manual refunded status

- **WHEN** an Administrator PATCHes status `refunded` directly
- **THEN** the response is 422 and points to the refund action
