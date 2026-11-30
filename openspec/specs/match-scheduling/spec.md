# match-scheduling Specification

## Purpose

Plans matches, breaks and custom programme items on the named courts so that the event-day programme is realistic and conflicts are visible.

## Requirements

### Requirement: Round planning ("Plan nu")

An Administrator SHALL be able to plan a round from a start time over two chosen active courts, splitting the round's matches in two halves played in parallel waves, each wave as long as its longest match.

#### Scenario: Plan round 1

- **WHEN** an Administrator plans a 16-match round on courts A and B
- **THEN** matches 1–8 are on court A and 9–16 on court B in parallel waves

#### Scenario: Host tries to plan

- **WHEN** a Host calls the plan endpoint
- **THEN** the response is 403

### Requirement: Round default durations

Matches SHALL default to the configured match duration (initially 3 minutes) and from the quarter-final onward to the configured final-round duration (initially 5 minutes).

#### Scenario: Quarter-final duration

- **WHEN** a 256 bracket is published with default settings
- **THEN** quarter-final, semi-final and final matches last 5 minutes and earlier matches 3 minutes

### Requirement: Break cadence

While planning a round the system SHALL insert a tournament-wide break of the configured length (initially 5 minutes) after a wave once the configured interval (initially 30 minutes) has elapsed, never after the last wave, and SHALL replace that round's automatic breaks when the round is re-planned. A break edited by hand SHALL be kept.

#### Scenario: Long round

- **WHEN** a round takes more than 30 minutes of waves
- **THEN** an automatic 5-minute tournament-wide break is inserted after the wave in which 30 minutes is reached

### Requirement: Manual overrides and custom items

An Administrator SHALL be able to change a match's court, start time and duration (1–60 minutes), add custom items (break, ceremony, maintenance, custom; 1–240 minutes) tournament-wide or per court, and swap the court and start time of two planned entries.

#### Scenario: Swap two matches

- **WHEN** an Administrator drags match X onto match Y
- **THEN** their courts and start times are exchanged

### Requirement: Conflict detection

The system SHALL flag overlapping entries on the same court and overlapping matches for the same known player.

#### Scenario: Double-booked court

- **WHEN** two matches on court A overlap in time
- **THEN** the schedule lists a court conflict naming both matches
