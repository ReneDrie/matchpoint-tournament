# tournament-settings Specification

## Purpose

Lets Administrators configure the edition (date, venue, fee, capacity, deadlines, planning and presentation defaults) and its courts.

## Requirements

### Requirement: Edition settings

An Administrator SHALL edit name, status, start time, registration deadline, timezone, venue, fee (0–100000 cents), capacity (32, 64, 128 or 256), match durations (1–60 minutes), break cadence, presentation defaults and the daily summary address and time, in tabs Algemeen, Planning, Presentatie and Banen; a fifth tab, Accounts, holds staff accounts.

#### Scenario: Invalid capacity

- **WHEN** capacity 100 is submitted
- **THEN** the response is 422

### Requirement: Court management

An Administrator SHALL add, rename, activate/deactivate and delete courts with names unique per edition; a court used by matches or schedule items SHALL NOT be deletable.

#### Scenario: Delete used court

- **WHEN** an Administrator deletes a court that has planned matches
- **THEN** the response is 409

### Requirement: Safe capacity changes

The system SHALL refuse a capacity change with 409 while the draw is published, and SHALL refuse a capacity lower than the number of confirmed players plus sponsor-reserved seats.

#### Scenario: Capacity change during tournament

- **WHEN** an Administrator changes capacity while the draw is published
- **THEN** the response is 409 and matches are untouched

#### Scenario: Capacity below confirmed players

- **GIVEN** 70 confirmed players
- **WHEN** capacity 64 is saved
- **THEN** the response is 422

### Requirement: Consistent dates

The system SHALL reject settings in which the registration deadline is later than the tournament start with 422.

#### Scenario: Deadline after start

- **WHEN** a deadline one day after the start time is saved
- **THEN** the response is 422
