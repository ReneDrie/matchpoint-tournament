<?php

declare(strict_types=1);

namespace Matchpoint;

use RuntimeException;

/**
 * Sends one email through the Brevo transactional API, with a connect and a total timeout.
 * Only bin/send-mail.php (through MailQueue) calls this; requests never wait on Brevo.
 */
final class MailTransport
{
    public const CONNECT_TIMEOUT_SECONDS = 5;
    public const TOTAL_TIMEOUT_SECONDS = 15;

    /** True when mail can actually leave: a real Brevo key, or the test-only fake. */
    public static function configured(): bool
    {
        if (self::usesFake()) return true;
        $key = trim((string)getenv('BREVO_API_KEY'));
        return $key !== '' && !str_contains($key, 'xxxxxxxx');
    }

    /**
     * @return array{ok: bool, retry: bool, message_id: ?string, error: string}
     *   retry is true for outcomes that may succeed later (network errors, timeouts, 429, 5xx).
     */
    public static function send(string $recipient, string $subject, string $html): array
    {
        $payload = json_encode([
            'sender' => ['name' => getenv('BREVO_FROM_NAME') ?: 'Matchpoint Tournament', 'email' => getenv('BREVO_FROM_EMAIL') ?: 'info@matchpointtournament.nl'],
            'to' => [['email' => $recipient]],
            'subject' => $subject,
            'htmlContent' => self::layout($html),
        ], JSON_THROW_ON_ERROR);

        [$status, $body] = self::usesFake()
            ? self::fake()
            : RequestLog::measure('brevo', static fn() => self::post($payload));

        $result = is_string($body) ? json_decode($body, true) : null;
        if ($status >= 200 && $status < 300 && is_array($result) && isset($result['messageId'])) {
            return ['ok' => true, 'retry' => false, 'message_id' => (string)$result['messageId'], 'error' => ''];
        }
        $retry = $status === 0 || $status === 429 || $status >= 500;
        $error = $status === 0 ? 'Brevo niet bereikbaar' : "Brevo antwoordde {$status}";
        if (is_array($result) && isset($result['message'])) $error .= ': ' . substr((string)$result['message'], 0, 150);
        return ['ok' => false, 'retry' => $retry, 'message_id' => null, 'error' => $error];
    }

    /** The branded frame around every message body. */
    public static function layout(string $html): string
    {
        return '<div style="margin:0;background:#f5f1f5;padding:32px;font-family:Arial,sans-serif;color:#2b1f2c"><div style="max-width:620px;margin:auto;background:#fff;border-radius:14px;overflow:hidden"><div style="height:10px;background:#ff0065"></div><div style="padding:30px"><p style="margin:0 0 24px;color:#400046;font-weight:800;letter-spacing:1px">MATCHPOINT TOURNAMENT</p>' . $html . '<p style="margin:30px 0 0;padding-top:20px;border-top:1px solid #eee;color:#756d76;font-size:12px">TVA Arkel · Hoefpad 5, 4241 DT Arkel</p></div></div></div>';
    }

    /** @return array{0: int, 1: string|false} HTTP status (0 when there was no answer) and body. */
    private static function post(string $payload): array
    {
        $url = trim((string)getenv('BREVO_API_URL')) ?: 'https://api.brevo.com/v3/smtp/email';
        $headers = ['Content-Type: application/json', 'Accept: application/json', 'api-key: ' . trim((string)getenv('BREVO_API_KEY'))];
        if (function_exists('curl_init')) {
            $curl = curl_init($url);
            curl_setopt_array($curl, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $payload,
                CURLOPT_HTTPHEADER => $headers,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_CONNECTTIMEOUT => self::CONNECT_TIMEOUT_SECONDS,
                CURLOPT_TIMEOUT => self::TOTAL_TIMEOUT_SECONDS,
            ]);
            $body = curl_exec($curl);
            $status = $body === false ? 0 : (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
            return [$status, $body];
        }
        // Without curl the stream timeout bounds each read; the total is bounded by the same value.
        $context = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => implode("\r\n", $headers) . "\r\n",
            'content' => $payload,
            'timeout' => self::TOTAL_TIMEOUT_SECONDS,
            'ignore_errors' => true,
        ]]);
        $body = @file_get_contents($url, false, $context);
        $status = 0;
        foreach ($http_response_header ?? [] as $line) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $match)) $status = (int)$match[1];
        }
        return [$body === false ? 0 : $status, $body];
    }

    /**
     * Test-only Brevo: answers with the status in BREVO_FAKE_CONTROL_PATH ({"status": 503}),
     * 201 with a message id otherwise.
     *
     * @return array{0: int, 1: string}
     */
    private static function fake(): array
    {
        $path = (string)getenv('BREVO_FAKE_CONTROL_PATH');
        $control = $path !== '' && is_file($path) ? json_decode((string)file_get_contents($path), true) : null;
        $status = is_array($control) && isset($control['status']) ? (int)$control['status'] : 201;
        if ($status >= 200 && $status < 300) return [$status, json_encode(['messageId' => '<fake-' . bin2hex(random_bytes(6)) . '@brevo.test>'])];
        return [$status, json_encode(['code' => 'fake_error', 'message' => 'Fake Brevo error'])];
    }

    private static function usesFake(): bool
    {
        $enabled = strtolower(trim((string)getenv('BREVO_FAKE'))) === 'true';
        if ($enabled && getenv('APP_ENV') !== 'testing') {
            throw new RuntimeException('De fake e-mailprovider mag alleen in de testomgeving worden gebruikt.');
        }
        return $enabled;
    }
}
