<?php

declare(strict_types=1);

namespace Matchpoint;

use PDO;

/**
 * Fixed-window rate limiting in MySQL.
 *
 * Every attempt is counted with one atomic upsert, so parallel requests cannot slip past a
 * limit between a read and a write. Once a key goes over its limit it stays blocked until the
 * window length has passed since it was blocked; attempts made while blocked are still counted
 * but do not extend the block.
 */
final class RateLimiter
{
    private const MESSAGE = 'Te veel pogingen. Probeer het later opnieuw.';

    /** Counts an attempt and answers 429 when the limit is exceeded. */
    public static function check(PDO $db, string $scope, string $identifier, int $limit = 8, int $windowMinutes = 15): void
    {
        if (!self::allow($db, $scope, $identifier, $limit, $windowMinutes)) {
            Http::json(['error' => self::MESSAGE], 429);
        }
    }

    /**
     * Counts an attempt and returns whether it is within the limit, without answering. Used where
     * the caller must keep its response identical (soft limits such as reset mails per address).
     */
    public static function allow(PDO $db, string $scope, string $identifier, int $limit = 8, int $windowMinutes = 15): bool
    {
        $key = self::key($scope, $identifier);
        $window = max(1, $windowMinutes);
        // Assignments in ON DUPLICATE KEY UPDATE run left to right and see earlier results:
        // `attempts` is decided on the old window and block, `blocked_until` on the new count,
        // and the window restarts exactly when the count was reset to 1.
        $db->prepare(
            "INSERT INTO rate_limits (rate_key, attempts, window_started_at, blocked_until)
             VALUES (?, 1, NOW(), IF(1 > ?, NOW() + INTERVAL ? MINUTE, NULL))
             ON DUPLICATE KEY UPDATE
               attempts = IF(window_started_at <= NOW() - INTERVAL ? MINUTE
                             AND (blocked_until IS NULL OR blocked_until <= NOW()), 1, attempts + 1),
               blocked_until = IF(attempts = 1, NULL,
                                  IF(attempts > ?, IF(blocked_until IS NULL OR blocked_until <= NOW(),
                                                      NOW() + INTERVAL ? MINUTE, blocked_until), NULL)),
               window_started_at = IF(attempts = 1, NOW(), window_started_at)"
        )->execute([$key, $limit, $window, $window, $limit, $window]);

        $statement = $db->prepare('SELECT attempts FROM rate_limits WHERE rate_key = ?');
        $statement->execute([$key]);
        return (int)$statement->fetchColumn() <= $limit;
    }

    public static function clear(PDO $db, string $scope, string $identifier): void
    {
        $db->prepare('DELETE FROM rate_limits WHERE rate_key = ?')->execute([self::key($scope, $identifier)]);
    }

    private static function key(string $scope, string $identifier): string
    {
        return hash('sha256', $scope . '|' . strtolower(trim($identifier)));
    }
}
