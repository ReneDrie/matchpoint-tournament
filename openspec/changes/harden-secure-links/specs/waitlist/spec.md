## MODIFIED Requirements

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
