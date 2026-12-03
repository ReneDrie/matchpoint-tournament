## ADDED Requirements

### Requirement: Connection state on staff event-day views

The staff matches and schedule views SHALL show whether the connection is working and when data was last updated, and SHALL offer a manual resynchronise action.

#### Scenario: Wifi drops

- **WHEN** a refresh fails on the matches view
- **THEN** an offline indicator and the last update time are shown

### Requirement: Read-only offline matches

When the network is unavailable, including after a reload, the staff matches view SHALL show the last loaded matches and schedule from the device, marked as possibly outdated, and SHALL disable winner entry. Cached data SHALL be removed from the device on logout.

#### Scenario: Reload without network

- **GIVEN** a Host loaded the matches earlier
- **WHEN** the page is reloaded while offline
- **THEN** the cached matches are shown read-only with a stale-data notice

#### Scenario: Tap while offline

- **WHEN** a Host taps a player while offline
- **THEN** no request is queued and a message says results can be entered once the connection is back

#### Scenario: Logout

- **WHEN** a Host logs out
- **THEN** no match or player data remains stored on the device

### Requirement: Unambiguous save feedback

When a winner submission fails or times out, the view SHALL state that the result is not confirmed, and SHALL reload that match from the server as soon as the connection returns before allowing another entry for it.

#### Scenario: Timeout during save

- **GIVEN** the connection drops after a Host confirms a winner
- **WHEN** the connection returns
- **THEN** the view shows the server's actual state for that match, saved or not
