# player-registration Specification

## Purpose

Lets adults register publicly for the active tournament edition, with validation of eligibility, consent and public capacity, before they are sent to payment.

## Requirements

### Requirement: Active edition drives the registration form

The system SHALL expose the earliest-starting edition with status `registration` or `live`, with its name, date, location, fee and public availability, via `GET /api/public/tournament` (404 when there is none). It SHALL accept registrations only for an edition with status `registration` and respond 409 otherwise.

#### Scenario: No edition open

- **WHEN** no tournament has status `registration`
- **THEN** `POST /api/registrations` responds 409

#### Scenario: Public availability excludes sponsor-reserved seats

- **GIVEN** capacity 256, 200 occupied seats and 10 unused seats held by active sponsors
- **WHEN** a visitor loads `GET /api/public/tournament`
- **THEN** `public_spots_available` is 46 and `sponsor_reserved_spots` is 10

### Requirement: Required registration fields

The system SHALL require name, a valid email address (stored lowercased), phone number, date of birth and a free-text walk-on song, and SHALL respond 422 when any is missing or invalid.

#### Scenario: Missing walk-on song

- **WHEN** a registration is submitted without `entrance_song_query`
- **THEN** the response is 422 and no player is created

### Requirement: Playing-strength qualification

The system SHALL require either a KNLTB number, or both a singles and a doubles strength, or an explicit declaration of no tennis association membership. The declaration SHALL be stored and SHALL satisfy this rule in every later edit by the player or staff.

#### Scenario: Only singles strength given

- **WHEN** a registration has a singles strength, no doubles strength, no KNLTB number and no membership declaration
- **THEN** the response is 422

#### Scenario: Staff edit of a non-member

- **GIVEN** a player registered with the no-membership declaration
- **WHEN** an Administrator changes their phone number
- **THEN** the change is saved without requiring a KNLTB number or strengths

### Requirement: Minimum age on tournament date

The system SHALL reject a registration with 422 when the player is younger than 18 on the tournament start date, evaluated in the tournament's timezone.

#### Scenario: Player turns 18 the day after the tournament

- **WHEN** the date of birth makes the player 18 one day after `starts_at`
- **THEN** the response is 422

### Requirement: Versioned consent

The system SHALL require acceptance of the privacy statement and the tournament terms, and SHALL store the edition's current privacy and terms versions with acceptance timestamps on the player record.

#### Scenario: Terms not accepted

- **WHEN** `accept_terms` is false
- **THEN** the response is 422

#### Scenario: Versions recorded

- **WHEN** a registration succeeds
- **THEN** the player stores the edition's `privacy_version` and `terms_version` and both acceptance timestamps

### Requirement: Public capacity check

The system SHALL refuse a public registration with 409 when occupied seats plus sponsor-reserved seats reach the edition capacity (32, 64, 128 or 256). Occupied seats SHALL count confirmed players, unexpired payment reservations and unexpired waitlist invitations.

#### Scenario: Edition full

- **WHEN** occupied plus sponsor-reserved seats equal capacity and the request has no waitlist invitation
- **THEN** the response is 409 and points the visitor to the waitlist

#### Scenario: Invited waitlist player

- **WHEN** the request carries a valid, unexpired waitlist invitation token for the same email
- **THEN** the capacity check is skipped because the invitation already holds a seat

### Requirement: Abuse protection on registration

The system SHALL silently accept (202) submissions that fill the honeypot field without creating a player, and SHALL rate-limit registrations to 10 per 30 minutes per client IP with 429.

#### Scenario: Bot fills honeypot

- **WHEN** the `website` field is non-empty
- **THEN** the response is 202 and nothing is stored

#### Scenario: Eleventh attempt

- **WHEN** an IP submits an 11th registration within 30 minutes
- **THEN** the response is 429

### Requirement: Staff shortcut hidden in production

The public registration page SHALL show the "Beheeromgeving" shortcut only in development builds, or in a production build made with `NEXT_PUBLIC_SHOW_ADMIN_SHORTCUT=true`.

#### Scenario: Production build

- **WHEN** the site is built for production without the variable
- **THEN** the registration page shows no link to the staff area

### Requirement: Spotify suggestion with free-text fallback

The system SHALL offer Spotify track suggestions for the walk-on song (5 results, market NL, query length 2–100) and SHALL keep the free-text song mandatory so that registration never depends on Spotify availability. Only canonical `open.spotify.com/track/<22 chars>` URLs SHALL be stored.

#### Scenario: Spotify not configured

- **WHEN** Spotify credentials are absent
- **THEN** the search endpoint responds 503 and the form still accepts free text

#### Scenario: Non-canonical URL submitted

- **WHEN** a registration carries a Spotify URL that is not a canonical track URL
- **THEN** the URL is discarded and the free text is stored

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
