<?php

declare(strict_types=1);

// Applies pending database migrations. Safe to run on every deploy: a second run does nothing.
//
//   php bin/migrate.php                 apply pending migrations
//   php bin/migrate.php --status        list applied and pending migrations
//   php bin/migrate.php --dry-run       show what would be applied
//   php bin/migrate.php --baseline=010  existing database without schema_migrations: record
//                                       everything up to 010 as applied, then apply the rest

use Matchpoint\Database;
use Matchpoint\Migrations;

require dirname(__DIR__) . '/bootstrap.php';

if (PHP_SAPI !== 'cli') exit(1);

$options = getopt('', ['status', 'dry-run', 'baseline:']);
$baseline = isset($options['baseline']) ? (string)$options['baseline'] : null;
if ($baseline !== null && !preg_match('/^\d{3}$/', $baseline)) {
    fwrite(STDERR, "--baseline verwacht een migratienummer van drie cijfers, bijvoorbeeld 010.\n");
    exit(1);
}

try {
    $migrations = new Migrations(Database::connect(), dirname(__DIR__) . '/database/migrations');
    if (isset($options['status'])) {
        $applied = $migrations->applied();
        foreach ($migrations->available() as $version) {
            echo (in_array($version, $applied, true) ? 'toegepast  ' : 'open       ') . $version . "\n";
        }
        exit(0);
    }
    $log = $migrations->run($baseline, isset($options['dry-run']));
    echo $log ? implode("\n", $log) . "\n" : "Niets toe te passen; de database is bij.\n";
} catch (Throwable $error) {
    fwrite(STDERR, 'Migratie mislukt: ' . $error->getMessage() . "\n");
    exit(1);
}
