-- Draw saves carry a version so two editors cannot silently overwrite each other.
ALTER TABLE draws
  ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 1 AFTER published_by;

-- How a match was decided. NULL while undecided.
ALTER TABLE matches
  ADD COLUMN result_type ENUM('played','bye','walkover') NULL AFTER winner_id;

UPDATE matches
SET result_type = IF(player_one_is_bye OR player_two_is_bye, 'bye', 'played')
WHERE winner_id IS NOT NULL;
