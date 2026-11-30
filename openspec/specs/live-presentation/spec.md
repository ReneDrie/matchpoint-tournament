# live-presentation Specification

## Purpose

Drives a public full-screen slideshow at the venue with sponsor, custom, image and live match slides managed by Administrators.

## Requirements

### Requirement: Slide management

An Administrator SHALL be able to create, edit, activate/deactivate, reorder and delete slides of type custom, image, sponsor, upcoming matches, round announcement and featured round, each with a duration that is clamped to 3–300 seconds. Image slides SHALL only be created through upload.

#### Scenario: Reorder slides

- **WHEN** an Administrator moves a slide up
- **THEN** the public slideshow uses the new order

#### Scenario: Host edits slides

- **WHEN** a Host calls a slide mutation endpoint
- **THEN** the response is 403

### Requirement: Image slide upload

The system SHALL accept JPG, PNG and WebP images up to 10 MB, verified by content type and image decoding, stored under a random file name, and shown full-screen with `object-fit: contain`.

#### Scenario: Disguised file

- **WHEN** a non-image file is uploaded with a `.jpg` extension
- **THEN** the upload is rejected

### Requirement: Public live feed

`GET /api/public/live` SHALL return active slides, the configured number of upcoming scheduled matches and the featured round, without email, phone, date of birth or KNLTB number.

#### Scenario: No personal data

- **WHEN** an anonymous visitor fetches the live feed
- **THEN** the payload contains only player names, rounds, courts and times for matches, plus the edition, slides and sponsor names and logos

### Requirement: Full-screen presentation route

`/presentatie` SHALL show the active slides full-screen and refresh its data every 5 seconds, keeping the last loaded data when a refresh fails.

#### Scenario: Wifi drops

- **WHEN** a refresh fails
- **THEN** the screen keeps showing the last loaded slides
