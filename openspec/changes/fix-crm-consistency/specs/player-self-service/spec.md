## MODIFIED Requirements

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
