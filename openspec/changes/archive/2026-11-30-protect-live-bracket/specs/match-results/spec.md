## ADDED Requirements

### Requirement: Expected-state winner entry

A winner submission SHALL include the winner the client currently sees (or none); when it differs from the stored winner the system SHALL respond 409 with the current match state instead of applying a correction.

#### Scenario: Stale second tap

- **GIVEN** Host A recorded player X and Host B still sees no winner
- **WHEN** Host B taps player Y
- **THEN** the response is 409, nothing changes, and Host B's view shows X as winner

#### Scenario: Repeated identical tap

- **WHEN** the same winner is submitted twice with the same expected state
- **THEN** the second request changes nothing and writes no extra audit entry

### Requirement: Correction impact preview

Before a correction is confirmed, the UI SHALL list the later matches whose results or slots will be cleared.

#### Scenario: Correct a round-2 result

- **GIVEN** the previous winner has already won round 3
- **WHEN** staff choose the other player for the round-2 match
- **THEN** the confirmation names the round-3 match whose result will be cleared

### Requirement: Staff match view stays current

The staff matches view SHALL refresh at least every 10 seconds and immediately after each mutation.

#### Scenario: Result on another device

- **WHEN** Host A records a winner
- **THEN** Host B's matches view shows it within 10 seconds

### Requirement: Clear a result

Administrators and Hosts SHALL be able to clear the result of a completed match that was entered by mistake, after confirmation and with the same expected-state check and impact preview as a correction. Clearing SHALL remove the winner from dependent later matches. Bye matches SHALL NOT be clearable.

#### Scenario: Result entered on the wrong match

- **WHEN** a Host clears the result of a completed match
- **THEN** the match has no winner, its status is no longer complete and the next match's slot is empty

#### Scenario: Clear a bye match

- **WHEN** staff try to clear a match that was completed by a bye
- **THEN** the response is 409

### Requirement: Results only for a live tournament

Winner entry, correction and clearing SHALL only be accepted while the draw is published and the edition is not completed or archived; otherwise the system SHALL respond 409.

#### Scenario: Archived edition

- **WHEN** a winner is submitted for a match of an archived edition
- **THEN** the response is 409 and nothing changes

### Requirement: Walkover

Administrators and Hosts SHALL be able to record a walkover for a match when a player is absent or withdrawn. The opponent SHALL advance, and the result SHALL be shown as a walkover on staff and public views.

#### Scenario: No-show

- **WHEN** a Host records a walkover against player A
- **THEN** player B advances and the match shows "walkover"
