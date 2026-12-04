# match-scheduling Specification

## Purpose

Plans matches, breaks and custom programme items on the named courts so that the event-day programme is realistic and conflicts are visible.

## Requirements

### Requirement: Round planning ("Plan nu")

An Administrator SHALL be able to plan a round over two chosen active courts. The round's playable matches (excluding bye and already completed matches) SHALL be split in two halves played in parallel waves, each wave as long as its longest match. The start time SHALL default to the end of the last planned entry of the previous round.

#### Scenario: Plan round 1

- **WHEN** an Administrator plans a 16-match round on courts A and B
- **THEN** matches 1–8 are on court A and 9–16 on court B in parallel waves

#### Scenario: Host tries to plan

- **WHEN** a Host calls the plan endpoint
- **THEN** the response is 403

#### Scenario: Byes not planned

- **GIVEN** round 1 of a 256 draw has 56 bye matches
- **WHEN** round 1 is planned
- **THEN** only the 72 playable matches get a court and time

#### Scenario: Next round default start

- **GIVEN** round 1 ends at 11:42
- **WHEN** the Administrator opens Plan nu for round 2
- **THEN** the proposed start time is 11:42

### Requirement: Round default durations

Matches SHALL default to the configured match duration (initially 3 minutes) and from the quarter-final onward to the configured final-round duration (initially 5 minutes).

#### Scenario: Quarter-final duration

- **WHEN** a 256 bracket is published with default settings
- **THEN** quarter-final, semi-final and final matches last 5 minutes and earlier matches 3 minutes

### Requirement: Break cadence

While planning, the system SHALL insert a tournament-wide break of the configured length (initially 5 minutes) after the wave in which the configured interval (initially 30 minutes) since the previous break, or since the start of the day, has elapsed. The interval SHALL be counted across rounds. Re-planning a round SHALL replace only that round's automatic breaks.

#### Scenario: Long round

- **WHEN** a round takes more than 30 minutes of waves
- **THEN** an automatic 5-minute tournament-wide break is inserted after the wave in which 30 minutes is reached

#### Scenario: Break carried into next round

- **GIVEN** round 1 ended 25 minutes after the last break
- **WHEN** round 2 is planned
- **THEN** the first break in round 2 falls after the wave that crosses 5 more minutes

### Requirement: Manual overrides and custom items

An Administrator SHALL be able to change a match's court, start time and duration (1–60 minutes), add custom items (break, ceremony, maintenance, custom; 1–240 minutes) tournament-wide or per court, and swap the court and start time of two planned entries.

#### Scenario: Swap two matches

- **WHEN** an Administrator drags match X onto match Y
- **THEN** their courts and start times are exchanged

### Requirement: Conflict detection

The system SHALL flag every overlap between entries on the same court, every match that overlaps a tournament-wide item, every overlap for the same known player, and every match that starts before both of its feeder matches have ended.

#### Scenario: Double-booked court

- **WHEN** two matches on court A overlap in time
- **THEN** the schedule lists a court conflict naming both matches

#### Scenario: Match during break

- **WHEN** a match is moved into a tournament-wide break
- **THEN** a break conflict is shown

#### Scenario: Semi-final before quarter-final ends

- **WHEN** a semi-final starts before one of its quarter-finals ends
- **THEN** a feeder-order conflict is shown even though the players are still unknown

### Requirement: Chronological court lanes

Each court lane SHALL list its matches and court-bound items in order of start time.

#### Scenario: After a swap

- **WHEN** match 3 and match 9 swap times
- **THEN** both lanes list their entries chronologically

### Requirement: Touch-friendly reordering

Every action available via drag-and-drop SHALL also be available through explicit controls usable on touch devices.

#### Scenario: Tablet

- **WHEN** an Administrator uses a tablet
- **THEN** they can move a match earlier or later without drag-and-drop
