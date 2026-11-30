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
