## ADDED Requirements

### Requirement: Published draw is locked

Once a draw is published the system SHALL refuse slot edits and re-publishing with 409; matches and results SHALL only be removed through the explicit reset action.

#### Scenario: Re-publish attempt

- **WHEN** an Administrator calls publish on an already published draw
- **THEN** the response is 409 and all matches and results are unchanged

#### Scenario: Slot edit after publish

- **WHEN** a slot change is saved on a published draw
- **THEN** the response is 409

### Requirement: Explicit draw reset

An Administrator SHALL be able to reset a published draw back to draft only after confirming with the edition name; the confirmation SHALL state how many completed results will be lost, and the reset SHALL remove all matches and automatic schedule breaks and be audited.

#### Scenario: Reset with results

- **GIVEN** 40 matches have results
- **WHEN** the Administrator opens reset
- **THEN** the dialog states that 40 results will be lost and requires typing the edition name

#### Scenario: Host attempts reset

- **WHEN** a Host calls the reset endpoint
- **THEN** the response is 403

### Requirement: Versioned draw saves

Each draw save SHALL include the draw version it was based on; a save based on an outdated version SHALL respond 409 and the editor SHALL reload the current draw and show that someone else changed it.

#### Scenario: Two editors

- **GIVEN** Administrators A and B loaded version 7
- **WHEN** A saves and then B saves
- **THEN** B receives 409 and sees A's placements after reload

#### Scenario: Failed save

- **WHEN** a save fails validation
- **THEN** the editor shows the error and reverts to the last server state

### Requirement: Withdrawn players and the draw

When a placed player is cancelled or refunded while the draw is in draft, the system SHALL free their position and tell the Administrator which position became empty. When the draw is published, the player SHALL stay in the bracket and their next unplayed match SHALL be flagged as needing a walkover.

#### Scenario: Cancel during draft

- **GIVEN** a player is placed on position 12 of a draft draw
- **WHEN** an Administrator cancels that player
- **THEN** position 12 is empty and the draw can still be saved

#### Scenario: Cancel after publish

- **GIVEN** a published draw
- **WHEN** an Administrator cancels a player who has an unplayed match
- **THEN** the bracket is unchanged and that match is flagged for a walkover
