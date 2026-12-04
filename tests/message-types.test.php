<?php

declare(strict_types=1);

// Guards against the bug where a message type used in code could not be stored in the message log.
require dirname(__DIR__) . '/backend/src/Mail.php';

use Matchpoint\Mail;

// The router, the shared functions and the queue itself (daily summary) enqueue mail.
$root = dirname(__DIR__) . '/backend';
$source = isset($argv[1]) ? file_get_contents($argv[1]) : file_get_contents("{$root}/public/index.php") . file_get_contents("{$root}/src/functions.php") . file_get_contents("{$root}/src/MailQueue.php");
$calls = preg_match_all('/(?:MailQueue::|self::)enqueue\(/', $source);
preg_match_all('/(?:MailQueue::|self::)enqueue\(\s*\$(?:this->)?db,\s*\'([a-z_]+)\',/', $source, $matches);
$types = $matches[1];
$failures = [];
if ($calls === 0) $failures[] = 'Geen MailQueue::enqueue-aanroepen gevonden.';
if (count($types) !== $calls) $failures[] = "Niet elke aanroep gebruikt een letterlijk berichttype ({$calls} aanroepen, " . count($types) . ' typen).';
foreach (array_unique($types) as $type) {
    if (!in_array($type, Mail::MESSAGE_TYPES, true)) $failures[] = "Berichttype '{$type}' ontbreekt in Mail::MESSAGE_TYPES.";
}

// No request waits on Brevo: only the queue worker talks to the provider, and the old direct
// sender is gone. Every file under backend/ (except vendor) is checked.
if (!isset($argv[1])) {
    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
    foreach ($files as $file) {
        $path = $file->getPathname();
        if (!str_ends_with($path, '.php') || str_contains($path, '/vendor/')) continue;
        $code = (string)file_get_contents($path);
        $name = substr($path, strlen($root) + 1);
        if (str_contains($code, 'sendTransactionalEmail')) $failures[] = "{$name}: sendTransactionalEmail bestaat niet meer; gebruik MailQueue::enqueue.";
        if ($name !== 'src/MailQueue.php' && str_contains($code, 'MailTransport::send(')) $failures[] = "{$name}: alleen MailQueue mag MailTransport::send aanroepen.";
        if ($name !== 'src/MailTransport.php' && str_contains($code, 'api.brevo.com')) $failures[] = "{$name}: Brevo wordt alleen in MailTransport aangeroepen.";
    }
    // Every queued message type has a body in the worker.
    $queue = (string)file_get_contents("{$root}/src/MailQueue.php");
    foreach (array_unique($types) as $type) {
        if (!str_contains($queue, "'{$type}' => \$this->")) $failures[] = "MailQueue heeft geen sjabloon voor '{$type}'.";
    }
}
foreach (Mail::MESSAGE_TYPES as $type) {
    if (strlen($type) > 40) $failures[] = "Berichttype '{$type}' past niet in VARCHAR(40).";
}
$schema = file_get_contents(dirname(__DIR__) . '/backend/database/schema.sql');
if (!preg_match('/CREATE TABLE email_messages \(.*?message_type VARCHAR\(40\) NOT NULL/s', $schema)) $failures[] = 'schema.sql: email_messages.message_type is geen VARCHAR(40).';
foreach (['manage_url', 'accept_url', 'invite_url', 'reset_url', 'token', 'invitation_token'] as $key) {
    if (!Mail::isSecretMetadataKey($key)) $failures[] = "Metadatasleutel '{$key}' wordt niet als geheim herkend.";
}
foreach (['player_id', 'invitation_id', 'expires_at'] as $key) {
    if (Mail::isSecretMetadataKey($key)) $failures[] = "Metadatasleutel '{$key}' wordt onterecht geweigerd.";
}

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo 'message types ok (' . count($types) . " aanroepen, geen Brevo-aanroep buiten de wachtrij)\n";
