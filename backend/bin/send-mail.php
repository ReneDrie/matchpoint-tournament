<?php

declare(strict_types=1);

// Email worker: run from cron every minute (see docs/DEPLOYMENT_TRANSIP.md).
//
//   php bin/send-mail.php [--seconds=50] [--max=<n>]
//
// Queues the daily summary once its time has passed, then sends due jobs in batches of 20 until
// none are left or the time is up. Failed deliveries are retried after 1, 2, 4 and 8 minutes and
// marked failed after the fifth attempt. Without BREVO_API_KEY nothing is sent and the mail stays
// queued. Prints one line for the cron log, with counts only. Exit codes: 0 done, 1 failed,
// 2 bad option, 3 another run is still busy.

use Matchpoint\Database;
use Matchpoint\MailQueue;
use Matchpoint\MailTransport;

require dirname(__DIR__) . '/bootstrap.php';

$seconds = 50;
$max = null;
foreach (array_slice($argv, 1) as $argument) {
    if (preg_match('/^--seconds=(\d+)$/', $argument, $match) && (int)$match[1] > 0) {
        $seconds = (int)$match[1];
    } elseif (preg_match('/^--max=(\d+)$/', $argument, $match) && (int)$match[1] > 0) {
        // Stops after this many sent emails; used to rehearse an interrupted run.
        $max = (int)$match[1];
    } else {
        fwrite(STDERR, "Onbekende optie: {$argument}\nGebruik: php bin/send-mail.php [--seconds=50] [--max=<aantal>]\n");
        exit(2);
    }
}

$started = hrtime(true);
$db = Database::connect();

// One cron run at a time; claimed jobs already keep parallel runs from sending the same email.
$lockName = 'mpt-send-mail:' . (string)$db->query('SELECT DATABASE()')->fetchColumn();
$lock = $db->prepare('SELECT GET_LOCK(?, 0)');
$lock->execute([$lockName]);
if ((int)$lock->fetchColumn() !== 1) {
    echo gmdate('Y-m-d\TH:i:s\Z') . " send-mail skipped: another run is still busy\n";
    exit(3);
}

try {
    $queue = new MailQueue($db);
    $summaries = $queue->enqueueDailySummaries();
    $counts = $queue->run($seconds, $max);
} catch (Throwable $error) {
    if ($db->inTransaction()) $db->rollBack();
    error_log('send-mail failed: ' . $error->getMessage());
    echo gmdate('Y-m-d\TH:i:s\Z') . " send-mail failed\n";
    exit(1);
}

$waiting = (int)$db->query("SELECT COUNT(*) FROM email_jobs WHERE status = 'queued'")->fetchColumn();
$parts = ['summaries=' . $summaries];
foreach ($counts as $key => $value) $parts[] = "{$key}={$value}";
$parts[] = "queued={$waiting}";
if (!MailTransport::configured()) $parts[] = 'brevo=off';
$milliseconds = (int)round((hrtime(true) - $started) / 1e6);
echo gmdate('Y-m-d\TH:i:s\Z') . ' send-mail ' . implode(' ', $parts) . " ms={$milliseconds}\n";
exit(0);
