<?php

declare(strict_types=1);

// Periodic maintenance: run from cron every 5 minutes (see docs/DEPLOYMENT_TRANSIP.md).
//
//   php bin/maintenance.php [--only=payments|reservations|waitlist|uploads] [--dry-run] [--uploads=<map>]
//
// Steps: re-check open Mollie payments, close stalled reservations, expire waitlist invitations,
// remove unreferenced uploads older than 24 hours. Prints one line for the cron log and writes an
// audit entry only when something changed. Exit codes: 0 done, 1 a step failed, 2 bad option,
// 3 another run is still busy.

use Matchpoint\Audit;
use Matchpoint\Database;
use Matchpoint\Maintenance;

require dirname(__DIR__) . '/bootstrap.php';

$steps = ['payments', 'reservations', 'waitlist', 'uploads'];
$only = null;
$dryRun = false;
$uploads = trim((string)getenv('UPLOADS_DIR')) ?: dirname(__DIR__) . '/public/uploads';
foreach (array_slice($argv, 1) as $argument) {
    if ($argument === '--dry-run') {
        $dryRun = true;
    } elseif (str_starts_with($argument, '--only=') && in_array(substr($argument, 7), $steps, true)) {
        $only = substr($argument, 7);
    } elseif (str_starts_with($argument, '--uploads=')) {
        $uploads = substr($argument, 10);
    } else {
        fwrite(STDERR, "Onbekende optie: {$argument}\nGebruik: php bin/maintenance.php [--only=" . implode('|', $steps) . "] [--dry-run] [--uploads=<map>]\n");
        exit(2);
    }
}

$started = hrtime(true);
$db = Database::connect();

// One run at a time. The lock name includes the database, because a MySQL server on shared
// hosting may serve other sites too. The lock ends with this connection.
$lockName = 'mpt-maintenance:' . (string)$db->query('SELECT DATABASE()')->fetchColumn();
$lock = $db->prepare('SELECT GET_LOCK(?, 0)');
$lock->execute([$lockName]);
if ((int)$lock->fetchColumn() !== 1) {
    echo gmdate('Y-m-d\TH:i:s\Z') . " maintenance skipped: another run is still busy\n";
    exit(3);
}

$maintenance = new Maintenance($db, $dryRun);
$results = [];
$failed = false;
foreach ($only === null ? $steps : [$only] as $step) {
    try {
        $results[$step] = $step === 'uploads' ? $maintenance->uploads($uploads) : $maintenance->$step();
    } catch (Throwable $error) {
        if ($db->inTransaction()) $db->rollBack();
        $failed = true;
        $results[$step] = ['failed' => 1];
        error_log("maintenance: step {$step} failed: " . $error->getMessage());
    }
}

$changed = ($results['payments']['confirmed'] ?? 0) + ($results['payments']['refund_required'] ?? 0)
    + ($results['payments']['expired'] ?? 0) + ($results['reservations']['expired'] ?? 0)
    + ($results['waitlist']['expired'] ?? 0) + ($results['uploads']['removed'] ?? 0);
if ($changed > 0 && !$dryRun) Audit::record($db, 'maintenance.run', 'system', null, null, null, $results);

$parts = [];
foreach ($results as $step => $counts) {
    $parts[] = $step . '(' . implode(' ', array_map(static fn($key, $value) => "{$key}={$value}", array_keys($counts), $counts)) . ')';
}
$milliseconds = (int)round((hrtime(true) - $started) / 1e6);
echo gmdate('Y-m-d\TH:i:s\Z') . ' maintenance' . ($dryRun ? ' dry-run' : '') . ' ' . implode(' ', $parts) . " ms={$milliseconds}\n";
exit($failed ? 1 : 0);
