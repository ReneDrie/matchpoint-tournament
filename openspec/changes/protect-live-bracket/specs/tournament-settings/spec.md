## ADDED Requirements

### Requirement: Safe capacity changes

The system SHALL refuse a capacity change with 409 while the draw is published, and SHALL refuse a capacity lower than the number of confirmed players plus sponsor-reserved seats.

#### Scenario: Capacity change during tournament

- **WHEN** an Administrator changes capacity while the draw is published
- **THEN** the response is 409 and matches are untouched

#### Scenario: Capacity below confirmed players

- **GIVEN** 70 confirmed players
- **WHEN** capacity 64 is saved
- **THEN** the response is 422

### Requirement: Consistent dates

The system SHALL reject settings in which the registration deadline is later than the tournament start with 422.

#### Scenario: Deadline after start

- **WHEN** a deadline one day after the start time is saved
- **THEN** the response is 422
