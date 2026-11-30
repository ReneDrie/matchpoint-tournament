## ADDED Requirements

### Requirement: Live tournament progress

The overview SHALL show real data: the next scheduled matches, the number of matches played out of the total with the current round, and the most recent registrations by registration time.

#### Scenario: During the tournament

- **GIVEN** 40 of 63 matches are complete
- **WHEN** a Host opens the overview
- **THEN** it shows "40 van 63 wedstrijden gespeeld" and the next scheduled matches

#### Scenario: Latest registrations

- **WHEN** a new player registers
- **THEN** that player is at the top of "Laatste inschrijvingen"

#### Scenario: Host sees no contact details

- **WHEN** a Host opens the overview
- **THEN** the latest registrations show names only
