# maintenance-jobs Specification

## Purpose

Keeps payments, seat reservations, waitlist invitations and uploaded files consistent through a scheduled job, so correctness never depends on a visitor or staff member opening a particular page.

## Requirements

### Requirement: Reconcile open payments

The maintenance job SHALL fetch the provider state of every payment that has been open for more than 10 minutes, and of every pending refund, and SHALL apply the same confirmation rules as the webhook.

#### Scenario: Missed webhook

- **GIVEN** a registrant paid but the webhook never arrived
- **WHEN** the job runs
- **THEN** the player is confirmed and receives the confirmation email exactly once

### Requirement: Expire lapsed reservations

The job SHALL mark a `payment_pending` registration `expired` once its reservation has lapsed and the provider reports the payment expired, canceled or failed.

#### Scenario: Abandoned checkout

- **WHEN** the job runs 20 minutes after a visitor closed the checkout
- **THEN** the registration is `expired` and its seat is free

### Requirement: Expire waitlist invitations

The job SHALL mark waitlist invitations `expired` once their 48 hours have passed, and reading the waitlist SHALL NOT change data.

#### Scenario: Invitation not used

- **WHEN** the job runs 49 hours after an invitation was sent
- **THEN** the entry is `expired` and its held seat is free

### Requirement: Remove orphaned uploads

The job SHALL delete files in the sponsor and presentation upload folders that no database row references and that are older than 24 hours.

#### Scenario: Upload without a row

- **WHEN** a file was stored but its slide was never saved
- **THEN** the job removes the file after 24 hours and keeps every referenced file

### Requirement: Safe to run repeatedly

The job SHALL be idempotent, SHALL prevent two runs from overlapping, and SHALL record what it changed without personal data.

#### Scenario: Overlapping runs

- **WHEN** a second run starts while the first is still working
- **THEN** the second run exits without changing anything

#### Scenario: Nothing to do

- **WHEN** the job runs and finds nothing to change
- **THEN** it writes no audit entry
