<?php

declare(strict_types=1);

namespace Matchpoint;

/**
 * Minimal .env loader for shared hosting, where SetEnv is not reliable across PHP handlers.
 * Real environment variables always win, so Docker and CI keep working unchanged.
 */
final class Env
{
    public static function load(string $path): void
    {
        if (!is_file($path) || !is_readable($path)) return;
        foreach (file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#' || !str_contains($line, '=')) continue;
            [$key, $value] = explode('=', $line, 2);
            $key = trim($key);
            if (!preg_match('/^[A-Z][A-Z0-9_]*$/', $key) || getenv($key) !== false) continue;
            $value = trim($value);
            $quote = $value[0] ?? '';
            if (($quote === '"' || $quote === "'") && strlen($value) >= 2 && str_ends_with($value, $quote)) {
                $value = substr($value, 1, -1);
            } elseif (($comment = strpos($value, ' #')) !== false) {
                $value = rtrim(substr($value, 0, $comment));
            }
            putenv("{$key}={$value}");
            $_ENV[$key] = $value;
        }
    }
}
