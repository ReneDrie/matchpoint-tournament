<?php

declare(strict_types=1);

namespace Matchpoint;

/**
 * One JSON line per API request, for diagnosing problems on event day.
 *
 * Logged: time, correlation id, method, route pattern, status, duration, response bytes and
 * the time spent in Mollie, Brevo and Spotify. Never logged: query strings, request bodies,
 * cookies, tokens, IP addresses or anything else that identifies a person. The route is reduced
 * to a pattern (`/api/admin/players/{id}`); unexpected path segments become `{x}`.
 *
 * Destination: `REQUEST_LOG_PATH` (a `{date}` in it becomes the UTC date, for one file per
 * day), otherwise PHP's error log.
 */
final class RequestLog
{
    private static ?int $startedAt = null;
    private static string $id = '';
    private static string $method = '';
    private static string $path = '';
    /** @var array<string, float> milliseconds per external service */
    private static array $services = [];

    public static function start(string $method, string $path): void
    {
        self::$startedAt = hrtime(true);
        self::$method = $method;
        self::$path = $path;
        self::$services = [];
        $given = (string)($_SERVER['HTTP_X_REQUEST_ID'] ?? '');
        self::$id = preg_match('/^[A-Za-z0-9-]{8,64}$/', $given) ? $given : bin2hex(random_bytes(8));
        header('X-Request-Id: ' . self::$id);
        // Buffer the response so its size is known when the request ends.
        ob_start();
        register_shutdown_function([self::class, 'finish']);
    }

    public static function id(): string
    {
        return self::$id;
    }

    /** Runs a call to an external service and adds its duration to the request's line. */
    public static function measure(string $service, callable $call): mixed
    {
        $started = hrtime(true);
        try {
            return $call();
        } finally {
            self::$services[$service] = round((self::$services[$service] ?? 0) + (hrtime(true) - $started) / 1e6, 1);
        }
    }

    /** `/api/admin/players/12/check-in` → `/api/admin/players/{id}/check-in`. */
    public static function route(string $path): string
    {
        $segments = array_map(static function (string $segment): string {
            if ($segment === '') return '';
            if (ctype_digit($segment)) return '{id}';
            return preg_match('/^[a-z][a-z0-9-]{0,39}$/', $segment) ? $segment : '{x}';
        }, explode('/', $path));
        return implode('/', $segments);
    }

    public static function line(int $status, int $bytes, float $milliseconds): string
    {
        $entry = [
            'ts' => gmdate('Y-m-d\TH:i:s\Z'),
            'id' => self::$id,
            'method' => self::$method,
            'route' => self::route(self::$path),
            'status' => $status,
            'ms' => round($milliseconds, 1),
            'bytes' => $bytes,
        ];
        if (self::$services !== []) $entry['services'] = self::$services;
        return json_encode($entry, JSON_UNESCAPED_SLASHES) ?: '{}';
    }

    public static function finish(): void
    {
        if (self::$startedAt === null) return;
        $bytes = max(0, (int)ob_get_length());
        $status = (int)(http_response_code() ?: 200);
        // A fatal error never reached the JSON error handler: count it as the 500 it is.
        $error = error_get_last();
        if ($error !== null && in_array($error['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) $status = 500;
        $line = self::line($status, $bytes, (hrtime(true) - self::$startedAt) / 1e6);
        self::$startedAt = null;

        $target = trim((string)getenv('REQUEST_LOG_PATH'));
        if ($target === '') {
            error_log('request ' . $line);
            return;
        }
        $file = str_replace('{date}', gmdate('Y-m-d'), $target);
        if (@file_put_contents($file, $line . "\n", FILE_APPEND | LOCK_EX) === false) error_log('request ' . $line);
    }
}
