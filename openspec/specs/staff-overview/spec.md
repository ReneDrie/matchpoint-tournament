# staff-overview Specification

## Purpose

Gives Administrators and Hosts a landing screen at `/beheer` with the key numbers of the edition after they log in.

## Requirements

### Requirement: Overview after login

`/beheer` SHALL show the login form to visitors without a session, and the overview to Administrators and Hosts. A Host who opens an Administrator-only screen SHALL see the overview instead.

#### Scenario: Host opens settings URL

- **WHEN** a Host navigates to `/beheer/instellingen`
- **THEN** the overview is shown

### Requirement: Key figures

The overview SHALL show the number of confirmed players with public seats available and sponsor-reserved seats, the occupancy percentage with the registration deadline, the number of active courts, and the number of first-round matches with the start time.

#### Scenario: Half full

- **GIVEN** capacity 64 and 32 confirmed players
- **WHEN** staff open the overview
- **THEN** occupancy shows 50%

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
