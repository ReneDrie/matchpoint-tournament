<?php

declare(strict_types=1);

namespace Matchpoint;

final class Http
{
    public static function json(array $payload, int $status = 200): never
    {
        http_response_code($status);
        echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        exit;
    }

    public static function input(): array
    {
        $data = json_decode(file_get_contents('php://input') ?: '{}', true);
        return is_array($data) ? $data : [];
    }

    /**
     * The client IP for rate limiting and audit. It is the connection's address, unless that
     * address is a configured trusted proxy (`TRUSTED_PROXIES`, comma-separated IPs): then it is
     * the right-most `X-Forwarded-For` entry that is not itself a trusted proxy. A forwarding
     * header from anyone else is ignored, so clients cannot choose their own rate-limit key.
     */
    public static function ip(): string
    {
        $remote = (string)($_SERVER['REMOTE_ADDR'] ?? '');
        $trusted = array_filter(array_map('trim', explode(',', (string)getenv('TRUSTED_PROXIES'))));
        if ($trusted !== [] && in_array($remote, $trusted, true)) {
            $forwarded = array_reverse(array_map('trim', explode(',', (string)($_SERVER['HTTP_X_FORWARDED_FOR'] ?? ''))));
            foreach ($forwarded as $candidate) {
                if (in_array($candidate, $trusted, true)) continue;
                if (filter_var($candidate, FILTER_VALIDATE_IP)) return substr($candidate, 0, 45);
                break;
            }
        }
        return substr($remote, 0, 45);
    }

    public static function bearerToken(): ?string
    {
        $header = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? '');
        return preg_match('/^Bearer\s+(.+)$/i', $header, $matches) ? trim($matches[1]) : null;
    }
}
