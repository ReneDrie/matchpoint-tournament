# player-self-service Specification

## Purpose

Lets registered players view and correct their own registration through single-use, 30-minute email links instead of passwords.

## Requirements

### Requirement: Secure manage links

Player manage links SHALL be single-use, valid for 30 minutes, stored only as a SHA-256 hash, and issuing a new link SHALL invalidate earlier unused links for that player.

#### Scenario: Second link issued

- **WHEN** a new link is issued for a player, for example on payment confirmation, while an older one is unused
- **THEN** the older link no longer works

### Requirement: View own registration

With a valid link the system SHALL return the player's own name, email, phone, date of birth, KNLTB number, strengths, walk-on song and registration status.

#### Scenario: Expired link

- **WHEN** a link older than 30 minutes is used
- **THEN** the response is 410

#### Scenario: Malformed token

- **WHEN** a token that is not 64 characters long is used
- **THEN** the response is 422

### Requirement: Update own registration

With a valid link the player SHALL be able to update, once:

- name and phone;
- date of birth;
- KNLTB number, strengths or the no-membership declaration;
- walk-on song, including reselecting a Spotify track.

The age rule SHALL be re-checked and the link SHALL be consumed. When the song text changes without a new track, the stored Spotify link SHALL be cleared. Email, consent and status SHALL NOT be editable.

#### Scenario: Update consumes link

- **WHEN** a player saves changes
- **THEN** the changes are stored and the same link cannot save again

#### Scenario: Under-age date of birth

- **WHEN** the new date of birth makes the player younger than 18 on the tournament date
- **THEN** the response is 422

#### Scenario: New song text

- **WHEN** a player replaces the song text without picking a Spotify track
- **THEN** the old Spotify link is removed

### Requirement: Enumeration-safe link request

`POST /api/players/access-link` SHALL always respond 202 with an identical body, SHALL only issue a link for a `confirmed` or `payment_pending` registration in the active edition (preferring `confirmed`), and SHALL never return 5xx because of the email being known.

#### Scenario: Known email

- **WHEN** a registered player requests a link
- **THEN** the response is 202 `{sent:true}`, a 30-minute link is emailed and the message is logged

#### Scenario: Unknown email

- **WHEN** an unregistered email requests a link
- **THEN** the response is 202 `{sent:true}` with the same body and no email is sent

#### Scenario: Duplicate stale registration

- **GIVEN** an email has an old abandoned `payment_pending` row and a newer `confirmed` row
- **WHEN** a link is requested
- **THEN** the link opens the confirmed registration
