<?php

declare(strict_types=1);

// Guards against the bug where a message type used in code could not be stored in the message log.
require dirname(__DIR__) . '/backend/src/Mail.php';

use Matchpoint\Mail;

// The router and the shared functions both send mail.
$source = isset($argv[1]) ? file_get_contents($argv[1]) : file_get_contents(dirname(__DIR__) . '/backend/public/index.php') . file_get_contents(dirname(__DIR__) . '/backend/src/functions.php');
$calls = preg_match_all('/(?<!function )sendTransactionalEmail\(/', $source);
preg_match_all("/(?<!function )sendTransactionalEmail\(.*?, '([a-z_]+)',/", $source, $matches);
$types = $matches[1];
$failures = [];
if ($calls === 0) $failures[] = 'Geen sendTransactionalEmail-aanroepen gevonden.';
if (count($types) !== $calls) $failures[] = "Niet elke aanroep gebruikt een letterlijk berichttype ({$calls} aanroepen, " . count($types) . ' typen).';
foreach (array_unique($types) as $type) {
    if (!in_array($type, Mail::MESSAGE_TYPES, true)) $failures[] = "Berichttype '{$type}' ontbreekt in Mail::MESSAGE_TYPES.";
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
echo 'message types ok (' . count($types) . " aanroepen)\n";
