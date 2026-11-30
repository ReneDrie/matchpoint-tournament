<?php

declare(strict_types=1);

namespace Matchpoint;

/**
 * The three public locations of the application. On TransIP they are:
 *   PUBLIC_APP_URL   https://example.nl/tournament              (static frontend)
 *   API_BASE_URL     https://example.nl/tournament/api          (this API)
 *   UPLOADS_BASE_URL https://example.nl/tournament/api/uploads  (uploaded media)
 * The older FRONTEND_URL / APP_URL / APP_BASE_PATH variables remain as fallbacks for local Docker.
 */
final class Urls
{
    public static function frontend(string $path = ''): string
    {
        return self::frontendBase() . self::suffix($path);
    }

    /** Scheme, host and port of the frontend, for the CORS allow-origin header. */
    public static function frontendOrigin(): string
    {
        $parts = parse_url(self::frontendBase());
        if (!isset($parts['scheme'], $parts['host'])) return 'http://localhost:3000';
        return $parts['scheme'] . '://' . $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : '');
    }

    /** $path is relative to the API, e.g. "/payments/mollie-webhook". */
    public static function api(string $path = ''): string
    {
        $base = self::env('API_BASE_URL');
        if ($base === '') {
            $base = rtrim(self::env('APP_URL') ?: 'http://localhost:8080', '/') . self::basePath('APP_BASE_PATH') . '/api';
        }
        return rtrim($base, '/') . self::suffix($path);
    }

    /** $path is the stored media path, e.g. "/uploads/sponsors/logo.png". Absolute URLs pass through. */
    public static function upload(?string $path): ?string
    {
        if (!$path) return null;
        if (preg_match('#^https?://#', $path)) return $path;
        $relative = '/' . ltrim((string)preg_replace('#^/?uploads/#', '', $path), '/');
        $base = self::env('UPLOADS_BASE_URL');
        if ($base === '') {
            $base = rtrim(self::env('APP_URL') ?: 'http://localhost:8080', '/') . self::basePath('APP_BASE_PATH') . '/uploads';
        }
        return rtrim($base, '/') . $relative;
    }

    private static function frontendBase(): string
    {
        $base = self::env('PUBLIC_APP_URL');
        if ($base !== '') return rtrim($base, '/');
        $path = self::basePath('NEXT_PUBLIC_BASE_PATH') ?: self::basePath('APP_BASE_PATH');
        return rtrim(self::env('FRONTEND_URL') ?: 'http://localhost:3000', '/') . $path;
    }

    private static function basePath(string $name): string
    {
        $path = trim(self::env($name), '/');
        return $path === '' ? '' : '/' . $path;
    }

    private static function suffix(string $path): string
    {
        return $path === '' ? '' : '/' . ltrim($path, '/');
    }

    private static function env(string $name): string
    {
        return trim((string)getenv($name));
    }
}
