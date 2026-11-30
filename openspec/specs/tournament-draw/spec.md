# tournament-draw Specification

## Purpose

Lets an Administrator place confirmed players and explicit byes on a manual 32/64/128/256-position knockout draw and publish it into a linked bracket.

## Requirements

### Requirement: Manual draw editing

An Administrator SHALL be able to place each confirmed player or an explicit bye on every draw position, with changes saved automatically. The system SHALL reject with 422 duplicate players, out-of-range positions, a position holding both a player and a bye, and players that are not `confirmed`.

#### Scenario: Same player twice

- **WHEN** a draw is saved with one player on two positions
- **THEN** the response is 422 and the previous draw is unchanged

#### Scenario: Host opens the draw

- **WHEN** a Host requests the draw endpoint
- **THEN** the response is 403

### Requirement: Player numbers follow draw positions

The system SHALL assign each placed player a public player number equal to their draw position.

#### Scenario: Player placed on position 17

- **WHEN** a player is saved on position 17
- **THEN** their public player number is 17

### Requirement: Publish validation

The system SHALL only publish a draw when every position holds a player or a bye and no opening match consists of two byes.

#### Scenario: Two byes in one opening match

- **WHEN** positions 3 and 4 are both byes
- **THEN** publishing responds 422 naming match 2

### Requirement: Bracket generation on publish

Publishing SHALL create all `log2(capacity)` rounds (`capacity − 1` matches) with links from every match to its next match and slot, and SHALL immediately complete bye matches and advance their player.

#### Scenario: 32-position draw

- **WHEN** a valid 32-position draw is published
- **THEN** 31 matches in 5 rounds exist and each non-final match links to its next match

#### Scenario: Player with a bye

- **WHEN** position 1 is a player and position 2 is a bye
- **THEN** match 1 is complete and that player occupies slot one of their round-2 match
