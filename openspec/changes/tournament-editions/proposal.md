# Proposal: tournament-editions

## Why

The plan says "multiple tournament editions are supported; one is active". The code does not do that:

- There is no endpoint to create an edition. The only insert is the seed.
- Nothing enforces a single active edition.
- Public routes pick tournaments with different rules.
- Many admin endpoints default to `tournament_id = 1`, and the frontend never sends a tournament id for players or exports.

Privacy and terms versions are stuck at `draft-1` because no setting changes them, so "versioned acceptance" exists only on paper. The 2027 edition cannot be prepared without database surgery.

## What Changes

- Administrators can create an edition, either by copying settings, courts, packages and slide templates from an existing edition or from defaults.
- Administrators can mark exactly one edition as active.
- The staff UI shows and switches the edition it works on. Every admin request carries the edition explicitly, and no admin route defaults to `tournament_id = 1`.
- Settings include the privacy statement and terms versions, each with a URL to its text.
- The registration form shows the versions and links to the texts.
- Results of completed editions stay publicly viewable.
- Out of scope: cross-edition player history.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `tournament-settings`: adds edition creation, a single active edition, explicit edition scoping and consent version management.
- `public-tournament-page`: past editions stay viewable.

## Impact

- The tournament routes and every admin route with a `tournament_id` fallback in `backend/public/index.php`.
- `TournamentApp` state, the hooks for players, exports and sponsors, `Settings`, and `Registration`.
- Migration (next free number): `tournaments.is_active` with a unique guard, plus consent URLs.
- Tests.
