-- Message types are validated in the application (Matchpoint\Mail::MESSAGE_TYPES),
-- so a new type can no longer fail the insert and break a user-facing flow.
ALTER TABLE email_messages
  MODIFY message_type VARCHAR(40) NOT NULL;

-- Remove bearer links that earlier versions logged in plain text.
-- This is deliberate, irreversible data removal.
UPDATE email_messages
SET metadata_json = JSON_REMOVE(metadata_json, '$.manage_url', '$.accept_url', '$.invite_url', '$.reset_url')
WHERE metadata_json IS NOT NULL
  AND JSON_TYPE(metadata_json) = 'OBJECT';
