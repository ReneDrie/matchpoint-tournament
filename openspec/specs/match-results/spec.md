# match-results Specification

## Purpose

Lets Hosts and Administrators record knockout winners with one tap on event day and keeps the bracket consistent when results are corrected.

## Requirements

### Requirement: One-tap winner entry

Administrators and Hosts SHALL be able to record the winner of a match that has two players, after a confirmation step. The winner SHALL be one of the match's two players, otherwise the system SHALL respond 422. A match with a bye or with only one player SHALL respond 409.

#### Scenario: Winner advances

- **WHEN** a Host confirms player A as winner of a round-1 match
- **THEN** the match is complete and player A occupies the linked slot of the next match

#### Scenario: Match not ready

- **WHEN** the only player present in a match is submitted as its winner
- **THEN** the response is 409

#### Scenario: Not a participant

- **WHEN** a player who is not in the match is submitted as winner
- **THEN** the response is 422

### Requirement: Safe correction

When a different winner is recorded for a completed match, the system SHALL remove the previous winner from all dependent later matches and clear their results, while keeping their court and time, and the UI SHALL warn that this is a correction.

#### Scenario: Correct a quarter-final

- **GIVEN** the previous winner already won their semi-final
- **WHEN** the quarter-final winner is corrected
- **THEN** the semi-final result and the final slot are cleared and the new winner occupies the semi-final slot

### Requirement: Round overview for staff

Administrators and Hosts SHALL see all matches grouped per round with players, status, court and time.

#### Scenario: Host opens matches

- **WHEN** a Host opens `/beheer/wedstrijden`
- **THEN** all rounds of the published bracket are listed
