# Tasks

## 1. Message log

- [x] 1.1 Migration (next free number): change `email_messages.message_type` to VARCHAR(40), scrub token URLs from `metadata_json`; mirror in `schema.sql`; verify by applying to a copy of the local DB
- [x] 1.2 Add an allowlist constant of message types and a test that greps every `sendTransactionalEmail` call type against it; verify the test fails on an unknown type
- [x] 1.3 Make `sendTransactionalEmail` refuse secret metadata keys; replace `manage_url`, `accept_url`, `invite_url` metadata with ids; verify with an integration test reading `email_messages`

## 2. Player access link

- [x] 2.1 Rewrite `POST /api/players/access-link` to scope to the active edition, prefer `confirmed`, and always return 202; verify integration tests for known, unknown and duplicate-row emails
- [x] 2.2 Verify end-to-end: request link → open `/mijn-inschrijving` → save changes, in the integration suite

## 3. Waitlist and invitations

- [x] 3.1 Return identical 202 for new and existing waitlist joins and update `WaitlistForm` copy; verify integration test
- [x] 3.2 Use the invited role in the staff invitation email text; verify the queued message body in a test
- [x] 3.3 Add a role choice (Administrator or Host) to the invite form, which today always sends Host; verify browser check and the stored role
- [x] 3.4 Update `docs/IMPLEMENTATION_STATUS.md` (section 1) and README endpoint notes
