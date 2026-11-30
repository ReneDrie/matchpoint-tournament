<?php

declare(strict_types=1);

namespace Matchpoint;

use DateTimeImmutable;
use PDO;

final class Auth
{
    private const COOKIE = 'mpt_session';
    /** bcrypt hash of a random string nobody knows; verified for unknown or inactive accounts. */
    private const DUMMY_HASH = '$2y$10$vnNLPc0uqteTLGP1NaQRc.VhtawL.gG5HIE4VplHLhoKo4uXckFyq';
    /** A session's last-seen time is written at most this often. */
    private const LAST_SEEN_INTERVAL_SECONDS = 300;

    public static function login(PDO $db, string $email, string $password): array
    {
        // One normalised address for the limiter, the lookup and the audit entry, so whitespace or
        // capitals cannot open a fresh rate-limit bucket.
        $email = strtolower(trim($email));
        $ip = Http::ip();
        RateLimiter::check($db, 'staff-login', $ip . '|' . $email, 8, 15);
        RateLimiter::check($db, 'staff-login-account', $email, 20, 60);
        RateLimiter::check($db, 'staff-login-ip', $ip, 50, 60);
        $statement = $db->prepare('SELECT id, name, email, password_hash, role, is_active FROM users WHERE email = ? LIMIT 1');
        $statement->execute([$email]);
        $user = $statement->fetch();

        // Unknown and inactive accounts still cost one hash verification, so response time does
        // not reveal which addresses have an account.
        $usable = $user && $user['is_active'];
        $valid = password_verify($password, $usable ? (string)$user['password_hash'] : self::DUMMY_HASH);
        if (!$usable || !$valid) {
            // Only a real address is kept: a password typed into the email field must not be logged.
            $payload = filter_var($email, FILTER_VALIDATE_EMAIL) ? ['email' => $email] : [];
            Audit::record($db, 'auth.login_failed', 'user', $user ? (int)$user['id'] : null, null, null, $payload);
            Http::json(['error' => 'E-mailadres of wachtwoord is onjuist.'], 401);
        }

        // A correct password ends the per-address and per-account count; the per-IP count stays.
        RateLimiter::clear($db, 'staff-login', $ip . '|' . $email);
        RateLimiter::clear($db, 'staff-login-account', $email);
        $token = bin2hex(random_bytes(32));
        $csrf = bin2hex(random_bytes(32));
        $expires = new DateTimeImmutable('+12 hours');
        $db->prepare(
            'INSERT INTO user_sessions (user_id, token_hash, csrf_token, ip_address, user_agent, expires_at)
             VALUES (?, ?, ?, ?, ?, ?)'
        )->execute([
            (int)$user['id'],
            hash('sha256', $token),
            $csrf,
            Http::ip() ?: null,
            substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 500) ?: null,
            $expires->format('Y-m-d H:i:s'),
        ]);
        $db->prepare('UPDATE users SET last_login_at = NOW() WHERE id = ?')->execute([(int)$user['id']]);
        self::setCookie($token, $expires->getTimestamp());
        Audit::record($db, 'auth.login', 'user', (int)$user['id'], (int)$user['id']);

        return self::publicUser($user, $csrf);
    }

    public static function current(PDO $db, bool $required = true): ?array
    {
        $token = $_COOKIE[self::COOKIE] ?? Http::bearerToken();
        if (!$token) {
            if ($required) Http::json(['error' => 'Log in om door te gaan.'], 401);
            return null;
        }

        $statement = $db->prepare(
            'SELECT u.id, u.name, u.email, u.role, u.is_active, s.id AS session_id, s.csrf_token,
                    s.last_seen_at IS NULL OR s.last_seen_at < NOW() - INTERVAL ' . self::LAST_SEEN_INTERVAL_SECONDS . ' SECOND AS seen_stale
             FROM user_sessions s JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ? AND s.expires_at > NOW() LIMIT 1'
        );
        $statement->execute([hash('sha256', $token)]);
        $user = $statement->fetch();
        if (!$user || !$user['is_active']) {
            self::clearCookie();
            if ($required) Http::json(['error' => 'Je sessie is verlopen. Log opnieuw in.'], 401);
            return null;
        }

        // Validity is checked on every request above; only the bookkeeping write is throttled.
        if ((int)$user['seen_stale'] === 1) {
            $db->prepare('UPDATE user_sessions SET last_seen_at = NOW() WHERE id = ?')->execute([(int)$user['session_id']]);
        }
        return self::publicUser($user, $user['csrf_token']);
    }

    public static function requireRole(PDO $db, array $roles): array
    {
        $user = self::current($db);
        if (!in_array($user['role'], $roles, true)) {
            Http::json(['error' => 'Je hebt geen toegang tot deze actie.'], 403);
        }
        return $user;
    }

    public static function verifyCsrf(array $user): void
    {
        $provided = (string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
        if ($provided === '' || !hash_equals($user['csrf_token'], $provided)) {
            Http::json(['error' => 'Ongeldige beveiligingstoken. Vernieuw de pagina en probeer opnieuw.'], 403);
        }
    }

    public static function logout(PDO $db): void
    {
        $token = $_COOKIE[self::COOKIE] ?? Http::bearerToken();
        if ($token) $db->prepare('DELETE FROM user_sessions WHERE token_hash = ?')->execute([hash('sha256', $token)]);
        self::clearCookie();
    }

    public static function issuePlayerToken(PDO $db, int $playerId, string $purpose = 'manage', string $lifetime = '+30 minutes'): string
    {
        $token = bin2hex(random_bytes(32));
        $expires = new DateTimeImmutable($lifetime);
        $db->prepare(
            'UPDATE player_access_tokens SET used_at = NOW() WHERE player_id = ? AND purpose = ? AND used_at IS NULL'
        )->execute([$playerId, $purpose]);
        $db->prepare(
            'INSERT INTO player_access_tokens (player_id, token_hash, purpose, expires_at) VALUES (?, ?, ?, ?)'
        )->execute([$playerId, hash('sha256', $token), $purpose, $expires->format('Y-m-d H:i:s')]);
        return $token;
    }

    private static function publicUser(array $user, string $csrf): array
    {
        return [
            'id' => (int)$user['id'],
            'name' => $user['name'],
            'email' => $user['email'],
            'role' => $user['role'],
            'csrf_token' => $csrf,
        ];
    }

    /** Cookie options; `Secure` everywhere except the plain-HTTP `local` and `testing` setups. */
    public static function cookieOptions(int $expires): array
    {
        return [
            'expires' => $expires,
            'path' => getenv('COOKIE_PATH') ?: '/',
            'secure' => !in_array(getenv('APP_ENV') ?: 'production', ['local', 'testing'], true),
            'httponly' => true,
            'samesite' => 'Lax',
        ];
    }

    private static function setCookie(string $token, int $expires): void
    {
        setcookie(self::COOKIE, $token, self::cookieOptions($expires));
    }

    private static function clearCookie(): void
    {
        setcookie(self::COOKIE, '', self::cookieOptions(time() - 3600));
    }
}
