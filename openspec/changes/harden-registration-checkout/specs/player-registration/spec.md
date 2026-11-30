## ADDED Requirements

### Requirement: Registration deadline enforced

The system SHALL reject public registrations with 409 once the edition's registration deadline has passed, unless the request carries a valid waitlist invitation.

#### Scenario: Direct API call after deadline

- **WHEN** `POST /api/registrations` is called one minute after the deadline
- **THEN** the response is 409 and no player or payment is created

### Requirement: Atomic seat reservation

Seat counting and reservation SHALL happen atomically so that concurrent registrations can never reserve more public seats than are available.

#### Scenario: Two requests for the last seat

- **GIVEN** exactly one public seat is free
- **WHEN** two valid registrations arrive concurrently
- **THEN** exactly one receives a checkout URL and the other receives 409

### Requirement: One active registration per email

The system SHALL allow at most one `payment_pending` or `confirmed` registration per email per edition; a repeat submission during an open checkout SHALL return the existing checkout instead of creating a second one.

#### Scenario: Double submit

- **WHEN** the same email submits twice within the reservation window
- **THEN** one player and one Mollie payment exist and both responses carry the same checkout URL

#### Scenario: Already confirmed

- **WHEN** a confirmed email registers again
- **THEN** the response is 409 and suggests requesting a manage link

### Requirement: Input limits return validation errors

Every public form field SHALL have a documented maximum length, and input that exceeds it SHALL be rejected with 422, never with a server error.

#### Scenario: Overlong song text

- **WHEN** a registration carries a 2000-character walk-on song
- **THEN** the response is 422 naming the field

### Requirement: Graceful Spotify outage

When Spotify is configured but unreachable, the search endpoint SHALL respond 503 and the form SHALL continue with free text.

#### Scenario: Spotify times out

- **WHEN** Spotify does not answer within the timeout
- **THEN** the search responds 503 and registration still works
