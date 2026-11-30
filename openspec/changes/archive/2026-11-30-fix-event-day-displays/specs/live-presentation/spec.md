## MODIFIED Requirements

### Requirement: Full-screen presentation route

`/presentatie` SHALL show the active slides full-screen and advance to the next slide after each slide's own duration, indefinitely. It SHALL refresh its data without overlapping requests and keep the last loaded data when a refresh fails. It SHALL visibly show the connection state and the time of the last successful update.

#### Scenario: Wifi drops

- **WHEN** a refresh fails
- **THEN** the screen keeps showing the last loaded slides and shows an offline indicator with the last update time

#### Scenario: Equal durations

- **GIVEN** three active slides of 10 seconds each
- **WHEN** 35 seconds pass
- **THEN** the screen has shown slide 1, 2, 3 and is back on slide 1

#### Scenario: Reload without network

- **GIVEN** the screen loaded data earlier
- **WHEN** the page is reloaded while offline
- **THEN** the cached slides are shown with a stale-data notice

## ADDED Requirements

### Requirement: Default slide duration from settings

New slides SHALL default to the edition's configured default slide duration.

#### Scenario: Default 15 seconds

- **GIVEN** the edition default is 15 seconds
- **WHEN** a slide is created without a duration
- **THEN** its duration is 15 seconds

### Requirement: Explicit upload size feedback

Uploads larger than the allowed size SHALL be rejected with 413 and a message naming the limit, and the server configuration SHALL allow the documented 10 MB.

#### Scenario: 8 MB photo

- **WHEN** an Administrator uploads an 8 MB JPG
- **THEN** the upload succeeds

#### Scenario: 12 MB photo

- **WHEN** an Administrator uploads a 12 MB JPG
- **THEN** the response is 413 stating the 10 MB limit

### Requirement: Partial slide updates

Updating a slide SHALL only change the fields that are supplied; an omitted field SHALL keep its value.

#### Scenario: Change only the duration

- **WHEN** a slide update contains only a new duration
- **THEN** the slide stays active and keeps its title

### Requirement: Valid sponsor slides

A sponsor slide SHALL reference an existing sponsor of the same edition, and the public feed SHALL leave out sponsor slides whose sponsor is inactive.

#### Scenario: Unknown sponsor

- **WHEN** a sponsor slide is saved with a sponsor id from another edition
- **THEN** the response is 422

#### Scenario: Sponsor deactivated

- **WHEN** a sponsor is deactivated
- **THEN** its slide no longer appears on `/presentatie`
