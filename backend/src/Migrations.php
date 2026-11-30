<?php

declare(strict_types=1);

namespace Matchpoint;

use PDO;
use RuntimeException;

/**
 * Numbered SQL migrations in database/migrations, recorded in schema_migrations.
 *
 * 001_baseline is the full schema after the prototype migrations 002-010, which were applied by
 * hand before this runner existed. On an empty database the runner applies the baseline and
 * records 002-010 as included; they are never executed.
 */
final class Migrations
{
    /** The last hand-applied prototype migration that 001_baseline already contains. */
    public const BASELINE_INCLUDES_UNTIL = '010';

    private const TABLE_SQL = 'CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(120) NOT NULL PRIMARY KEY,
  applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

    public function __construct(private PDO $db, private string $directory)
    {
    }

    /** @return list<string> versions (file names without .sql) in order */
    public function available(): array
    {
        $versions = array_map(static fn(string $file): string => basename($file, '.sql'), glob($this->directory . '/[0-9][0-9][0-9]_*.sql') ?: []);
        sort($versions, SORT_STRING);
        $numbers = array_map(static fn(string $version): string => substr($version, 0, 3), $versions);
        if (count($numbers) !== count(array_unique($numbers))) throw new RuntimeException('Twee migraties delen hetzelfde nummer.');
        return $versions;
    }

    /** @return list<string> */
    public function applied(): array
    {
        if (!$this->tableExists('schema_migrations')) return [];
        return $this->db->query('SELECT version FROM schema_migrations ORDER BY version')->fetchAll(PDO::FETCH_COLUMN);
    }

    /** @return list<string> */
    public function pending(): array
    {
        return array_values(array_diff($this->available(), $this->applied()));
    }

    /**
     * @param ?string $baseline for a database that predates this runner: record every migration
     *                          up to and including this number as applied, without running it
     * @return list<string> log lines
     */
    public function run(?string $baseline = null, bool $dryRun = false): array
    {
        $log = [];
        $hasTable = $this->tableExists('schema_migrations');
        $isEmpty = !$hasTable && $this->tableCount() === 0;

        if (!$hasTable && !$isEmpty && $baseline === null) {
            throw new RuntimeException(
                "Deze database heeft tabellen maar geen schema_migrations-tabel. Controleer met bin/schema-diff.php op welk niveau het schema staat en draai daarna: php bin/migrate.php --baseline=NNN (het nummer van de laatste migratie die al is toegepast)."
            );
        }
        if ($baseline !== null && ($hasTable || $isEmpty)) {
            throw new RuntimeException('--baseline is alleen bedoeld voor een bestaande database zonder schema_migrations-tabel.');
        }

        if (!$dryRun) $this->db->exec(self::TABLE_SQL);

        if ($baseline !== null) {
            foreach ($this->available() as $version) {
                if (strcmp(substr($version, 0, 3), $baseline) > 0) continue;
                if (!$dryRun) $this->record($version);
                $log[] = "geregistreerd  {$version} (al aanwezig)";
            }
        }

        $applied = $hasTable || !$dryRun ? $this->applied() : [];
        if ($baseline !== null) {
            foreach ($this->available() as $version) {
                if (strcmp(substr($version, 0, 3), $baseline) <= 0 && !in_array($version, $applied, true)) $applied[] = $version;
            }
        }
        foreach ($this->available() as $version) {
            if (in_array($version, $applied, true)) continue;
            $number = substr($version, 0, 3);
            $includedInBaseline = $number !== '001' && strcmp($number, self::BASELINE_INCLUDES_UNTIL) <= 0;
            if ($includedInBaseline) {
                if (!in_array('001_baseline', $applied, true)) throw new RuntimeException("Migratie {$version} hoort bij de baseline, maar 001_baseline is niet toegepast.");
                if (!$dryRun) $this->record($version);
                $log[] = "geregistreerd  {$version} (onderdeel van 001_baseline)";
                $applied[] = $version;
                continue;
            }
            if (!$dryRun) {
                foreach (self::statements((string)file_get_contents("{$this->directory}/{$version}.sql")) as $statement) {
                    $this->db->exec($statement);
                }
                $this->record($version);
            }
            $log[] = ($dryRun ? 'zou toepassen  ' : 'toegepast      ') . $version;
            $applied[] = $version;
        }
        return $log;
    }

    /**
     * Splits a SQL file into statements. Understands quotes and comments; the migration files
     * contain no stored routines, so a semicolon outside a string always ends a statement.
     *
     * @return list<string>
     */
    public static function statements(string $sql): array
    {
        $statements = [];
        $current = '';
        $length = strlen($sql);
        for ($i = 0; $i < $length; $i++) {
            $char = $sql[$i];
            $next = $sql[$i + 1] ?? '';
            if (($char === '-' && $next === '-') || $char === '#') {
                $end = strpos($sql, "\n", $i);
                $i = $end === false ? $length : $end - 1;
                continue;
            }
            if ($char === '/' && $next === '*') {
                $end = strpos($sql, '*/', $i + 2);
                $i = $end === false ? $length : $end + 1;
                continue;
            }
            if ($char === "'" || $char === '"' || $char === '`') {
                $current .= $char;
                for ($i++; $i < $length; $i++) {
                    $current .= $sql[$i];
                    if ($sql[$i] === '\\' && $char !== '`') {
                        $current .= $sql[++$i] ?? '';
                        continue;
                    }
                    if ($sql[$i] === $char) {
                        if (($sql[$i + 1] ?? '') === $char) {
                            $current .= $sql[++$i];
                            continue;
                        }
                        break;
                    }
                }
                continue;
            }
            if ($char === ';') {
                if (trim($current) !== '') $statements[] = trim($current);
                $current = '';
                continue;
            }
            $current .= $char;
        }
        if (trim($current) !== '') $statements[] = trim($current);
        return $statements;
    }

    private function record(string $version): void
    {
        $this->db->prepare('INSERT IGNORE INTO schema_migrations (version) VALUES (?)')->execute([$version]);
    }

    private function tableExists(string $table): bool
    {
        $statement = $this->db->prepare('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?');
        $statement->execute([$table]);
        return (int)$statement->fetchColumn() > 0;
    }

    private function tableCount(): int
    {
        return (int)$this->db->query('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()')->fetchColumn();
    }
}
