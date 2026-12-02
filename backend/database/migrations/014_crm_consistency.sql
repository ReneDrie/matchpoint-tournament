-- fix-crm-consistency: no-membership declaration, consent for staff-added players and an invoice
-- amount per sponsor. Mirrored in schema.sql.

-- 1. The "no tennis association membership" declaration is stored, so later edits accept it.
ALTER TABLE players
  ADD COLUMN no_association_membership BOOLEAN NOT NULL DEFAULT FALSE AFTER doubles_rating;

-- Registrations without a KNLTB number and without both strengths could only have been made
-- with the declaration (the API required one of the three).
UPDATE players
SET no_association_membership = TRUE
WHERE knltb_number IS NULL AND (singles_rating IS NULL OR doubles_rating IS NULL);

-- 2. Staff-added players have not accepted the privacy statement or terms themselves: record who
-- added them instead of an acceptance time.
ALTER TABLE players
  MODIFY privacy_accepted_at DATETIME NULL,
  MODIFY terms_accepted_at DATETIME NULL,
  ADD COLUMN added_by_user_id BIGINT UNSIGNED NULL AFTER terms_accepted_at,
  ADD COLUMN added_by_staff_at DATETIME NULL AFTER added_by_user_id,
  ADD CONSTRAINT players_added_by_fk FOREIGN KEY (added_by_user_id) REFERENCES users(id) ON DELETE SET NULL;

-- Players added by staff before this change got an acceptance time they never gave.
UPDATE players p
JOIN audit_log a ON a.entity_type = 'player' AND a.entity_id = p.id AND a.action = 'player.created_manually'
SET p.added_by_user_id = a.user_id,
    p.added_by_staff_at = a.created_at,
    p.privacy_accepted_at = NULL,
    p.terms_accepted_at = NULL;

-- 3. What a sponsor is invoiced; NULL means the package cost.
ALTER TABLE sponsors
  ADD COLUMN invoice_amount_cents INT UNSIGNED NULL AFTER player_limit_override;
