## MODIFIED Requirements

### Requirement: Manual participant registration

An Administrator SHALL be able to add a participant without payment, either as a regular confirmed player or as a sponsor-package player. The same field, age and duplicate-email rules as public registration SHALL apply. Regular players SHALL only be added when a seat is available under the same availability rule as public registration (confirmed players, live reservations, open invitations and sponsor-reserved seats). Sponsor-package players SHALL use their sponsor's unused allowance.

#### Scenario: Sponsor package full

- **WHEN** an Administrator adds a player to a sponsor whose package allowance is used up
- **THEN** the response is 409

#### Scenario: Duplicate email

- **WHEN** an Administrator adds a participant whose email already has an active registration
- **THEN** the response is 409

#### Scenario: Last seat held by a checkout

- **GIVEN** the only free seat is held by a live 15-minute payment reservation
- **WHEN** an Administrator adds a regular player
- **THEN** the response is 409

### Requirement: Check-in

Administrators and Hosts SHALL be able to check `confirmed` participants in and out on event day; check-in of any other status SHALL respond 409.

#### Scenario: Check in

- **WHEN** a Host checks in a confirmed participant
- **THEN** the participant shows a check-in time

#### Scenario: Cancelled participant

- **WHEN** a Host checks in a cancelled participant
- **THEN** the response is 409

## ADDED Requirements

### Requirement: Reactivation respects capacity

Changing a participant from `cancelled`, `refunded` or `expired` to `confirmed` SHALL require an available seat (or sponsor allowance for sponsor-package players).

#### Scenario: Reactivate into a full edition

- **GIVEN** the edition is full
- **WHEN** an Administrator sets a cancelled player back to confirmed
- **THEN** the response is 409

### Requirement: Sponsor limit only on (re)linking

The sponsor allowance SHALL only be checked when a player is newly linked to a sponsor or moved to another sponsor, never when editing other fields or cancelling.

#### Scenario: Cancel player of inactive sponsor

- **GIVEN** a sponsor was deactivated
- **WHEN** an Administrator cancels one of its players
- **THEN** the cancellation succeeds

### Requirement: Consent for staff-added participants

A participant added by staff SHALL NOT be recorded as having accepted the privacy statement or terms. The system SHALL record that staff added them and SHALL email the participant the applicable privacy statement and terms with a manage link.

#### Scenario: Sponsor player added by staff

- **WHEN** an Administrator adds a sponsor-package player
- **THEN** the record shows "added by staff" instead of an acceptance time, and the player receives an email with the privacy statement and terms
