<?php

declare(strict_types=1);

namespace Matchpoint;

use InvalidArgumentException;

final class Mail
{
    /** Every message type the API may log. Checked by tests/message-types.test.php. */
    public const MESSAGE_TYPES = [
        'secure_link',
        'payment_confirmation',
        'player_access_link',
        'waitlist_invitation',
        'daily_summary',
        'broadcast',
        'staff_invitation',
        'staff_password_reset',
        'staff_password_changed',
        'refund_required_notice',
        'staff_added_notice',
    ];

    public static function assertMessageType(string $messageType): void
    {
        if (!in_array($messageType, self::MESSAGE_TYPES, true)) {
            throw new InvalidArgumentException("Onbekend e-mailtype: {$messageType}");
        }
    }

    public static function isSecretMetadataKey(string $key): bool
    {
        $key = strtolower($key);
        return str_ends_with($key, '_url') || str_ends_with($key, 'token');
    }

    /**
     * The message log must never hold bearer tokens or links containing them.
     * Local and testing environments fail loudly; production strips the key and logs it.
     */
    public static function safeMetadata(array $metadata): array
    {
        $strict = in_array(getenv('APP_ENV'), ['local', 'testing'], true);
        foreach (array_keys($metadata) as $key) {
            if (!self::isSecretMetadataKey((string)$key)) continue;
            if ($strict) throw new InvalidArgumentException("E-mailmetadata mag geen geheime sleutel bevatten: {$key}");
            error_log("Mail: geheime metadatasleutel '{$key}' is niet opgeslagen.");
            unset($metadata[$key]);
        }
        return $metadata;
    }

    /** Test-only capture of outgoing mail bodies, so the suite can follow links. */
    public static function captureForTests(string $messageType, string $recipient, string $subject, string $html): void
    {
        $path = (string)getenv('MAIL_OUTBOX_PATH');
        if ($path === '' || getenv('APP_ENV') !== 'testing') return;
        $line = json_encode(['message_type' => $messageType, 'recipient' => $recipient, 'subject' => $subject, 'html' => $html], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        file_put_contents($path, $line . "\n", FILE_APPEND | LOCK_EX);
    }
}
