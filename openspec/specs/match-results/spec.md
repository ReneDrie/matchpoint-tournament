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

### Requirement: Connection state on staff event-day views

The staff matches and schedule views SHALL show whether the connection is working and when data was last updated, and SHALL offer a manual resynchronise action.

#### Scenario: Wifi drops

- **WHEN** a refresh fails on the matches view
- **THEN** an offline indicator and the last update time are shown

### Requirement: Read-only offline matches

When the network is unavailable, including after a reload, the staff matches view SHALL show the last loaded matches and schedule from the device, marked as possibly outdated, and SHALL disable winner entry. Cached data SHALL be removed from the device on logout.

#### Scenario: Reload without network

- **GIVEN** a Host loaded the matches earlier
- **WHEN** the page is reloaded while offline
- **THEN** the cached matches are shown read-only with a stale-data notice

#### Scenario: Tap while offline

- **WHEN** a Host taps a player while offline
- **THEN** no request is queued and a message says results can be entered once the connection is back

#### Scenario: Logout

- **WHEN** a Host logs out
- **THEN** no match or player data remains stored on the device

### Requirement: Unambiguous save feedback

When a winner submission fails or times out, the view SHALL state that the result is not confirmed, and SHALL reload that match from the server as soon as the connection returns before allowing another entry for it.

#### Scenario: Timeout during save

- **GIVEN** the connection drops after a Host confirms a winner
- **WHEN** the connection returns
- **THEN** the view shows the server's actual state for that match, saved or not
