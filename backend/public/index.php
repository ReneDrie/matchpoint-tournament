<?php

declare(strict_types=1);

use Matchpoint\Audit;
use Matchpoint\Auth;
use Matchpoint\Csv;
use Matchpoint\Database;
use Matchpoint\Http;
use Matchpoint\Mail;
use Matchpoint\PaymentGateway;
use Matchpoint\RateLimiter;
use Matchpoint\RequestLog;
use Matchpoint\SvgSanitizer;
use Matchpoint\Urls;
use Matchpoint\Xlsx;

// Only this folder is web-exposed. The application root (src/, vendor/, bin/, database/, .env)
// may live elsewhere: set APP_ROOT, or put an app-root.php next to this file (see app-root.example.php).
$appRoot = getenv('APP_ROOT') ?: (is_file(__DIR__ . '/app-root.php') ? require __DIR__ . '/app-root.php' : dirname(__DIR__));
require rtrim((string)$appRoot, '/') . '/bootstrap.php';

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: ' . Urls::frontendOrigin());
header('Vary: Origin');
header('Access-Control-Allow-Credentials: true');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-CSRF-Token, If-None-Match');
header('Access-Control-Expose-Headers: ETag, X-Request-Id');
header('Access-Control-Max-Age: 600');
header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
header('Cache-Control: no-store');
header('Strict-Transport-Security: max-age=31536000; includeSubDomains');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$method = $_SERVER['REQUEST_METHOD'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
$basePath = rtrim(getenv('APP_BASE_PATH') ?: '', '/');
if ($basePath !== '' && str_starts_with($path, $basePath)) $path = substr($path, strlen($basePath)) ?: '/';
RequestLog::start($method, $path);

function publicTournament(array $row): array
{
    return [
        'id' => (int)$row['id'],
        'name' => $row['name'],
        'slug' => $row['slug'],
        'status' => $row['status'],
        'starts_at' => $row['starts_at'],
        'registration_deadline_at' => $row['registration_deadline_at'],
        'timezone' => $row['timezone'],
        'venue' => ['name' => $row['venue_name'], 'address' => $row['venue_address']],
        'capacity' => (int)$row['capacity'],
        'registration_price' => [
            'amount_cents' => (int)$row['registration_price_cents'],
            'currency' => $row['currency'],
            'formatted' => '€ ' . number_format(((int)$row['registration_price_cents']) / 100, 2, ',', '.'),
        ],
        'schedule_defaults' => [
            'match_minutes' => (int)$row['default_match_minutes'],
            'quarter_finals_onward_minutes' => (int)$row['final_round_match_minutes'],
            'quarter_finals_start_round' => (int)$row['final_round_starts_at'],
            'break_every_minutes' => (int)$row['break_every_minutes'],
            'break_duration_minutes' => (int)$row['break_duration_minutes'],
        ],
        'presentation_defaults' => [
            'slide_seconds' => (int)$row['default_slide_seconds'],
            'upcoming_match_count' => (int)$row['upcoming_match_count'],
        ],
    ];
}

function adminTournament(array $row): array
{
    return array_merge(publicTournament($row), [
        'venue_name' => $row['venue_name'],
        'venue_address' => $row['venue_address'],
        'registration_price_cents' => (int)$row['registration_price_cents'],
        'default_match_minutes' => (int)$row['default_match_minutes'],
        'final_round_match_minutes' => (int)$row['final_round_match_minutes'],
        'final_round_starts_at' => (int)$row['final_round_starts_at'],
        'break_every_minutes' => (int)$row['break_every_minutes'],
        'break_duration_minutes' => (int)$row['break_duration_minutes'],
        'default_slide_seconds' => (int)$row['default_slide_seconds'],
        'upcoming_match_count' => (int)$row['upcoming_match_count'],
        'daily_summary_email' => $row['daily_summary_email'],
        'daily_summary_time' => substr((string)$row['daily_summary_time'], 0, 5),
    ]);
}

function spotifyRequest(string $url, array $options = []): array
{
    $handle = curl_init($url);
    $curlOptions = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 5,
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_HTTPHEADER => $options['headers'] ?? [],
    ];
    if (!empty($options['post'])) {
        $curlOptions[CURLOPT_POST] = true;
        $curlOptions[CURLOPT_POSTFIELDS] = $options['body'] ?? '';
    }
    curl_setopt_array($handle, $curlOptions);
    $body = RequestLog::measure('spotify', static fn() => curl_exec($handle));
    $status = (int)curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    $error = curl_error($handle);
    curl_close($handle);
    if ($body === false || $error !== '' || $status < 200 || $status >= 300) {
        throw new RuntimeException('Spotify is tijdelijk niet bereikbaar.');
    }
    $decoded = json_decode($body, true);
    if (!is_array($decoded)) throw new RuntimeException('Spotify gaf een ongeldig antwoord.');
    return $decoded;
}

/** Spotify base URL; only overridable in tests, to simulate an outage. */
function spotifyUrl(string $variable, string $default): string
{
    $override = getenv('APP_ENV') === 'testing' ? trim((string)getenv($variable)) : '';
    return rtrim($override !== '' ? $override : $default, '/');
}

function validSpotifyTrackUrl(mixed $value): ?string
{
    $url = trim((string)$value);
    if ($url === '') return null;
    return preg_match('#^https://open\.spotify\.com/track/[A-Za-z0-9]{22}$#', $url) ? $url : null;
}

function drawPayload(PDO $db, int $tournamentId): array
{
    $tournament = $db->prepare('SELECT id, name, capacity FROM tournaments WHERE id = ? LIMIT 1');
    $tournament->execute([$tournamentId]);
    $edition = $tournament->fetch();
    if (!$edition) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
    $capacity = (int)$edition['capacity'];
    $drawStatement = $db->prepare('SELECT id, status, bracket_size, published_at, updated_at, version FROM draws WHERE tournament_id = ? LIMIT 1');
    $drawStatement->execute([$tournamentId]);
    $draw = $drawStatement->fetch();
    $sizeMismatch = $draw && (int)$draw['bracket_size'] !== $capacity;
    $assigned = [];
    if ($draw) {
        $slotStatement = $db->prepare(
            'SELECT ds.position, ds.player_id, ds.is_bye, p.name AS player_name, p.email AS player_email, p.registration_status, s.name AS sponsor_name
             FROM draw_slots ds LEFT JOIN players p ON p.id = ds.player_id LEFT JOIN sponsors s ON s.id = p.sponsor_id
             WHERE ds.draw_id = ? ORDER BY ds.position'
        );
        $slotStatement->execute([(int)$draw['id']]);
        foreach ($slotStatement->fetchAll() as $slot) $assigned[(int)$slot['position']] = $slot;
    }
    $slots = [];
    for ($position = 1; $position <= $capacity; $position++) {
        $slot = $assigned[$position] ?? null;
        $slots[] = [
            'position' => $position,
            'player_id' => $slot && $slot['player_id'] !== null ? (int)$slot['player_id'] : null,
            'is_bye' => $slot ? (bool)$slot['is_bye'] : false,
            'player' => $slot && $slot['player_id'] !== null ? [
                'id' => (int)$slot['player_id'],
                'name' => $slot['player_name'],
                'email' => $slot['player_email'],
                'sponsor_name' => $slot['sponsor_name'],
                'registration_status' => $slot['registration_status'],
            ] : null,
        ];
    }
    $players = $db->prepare(
        "SELECT p.id, p.name, p.email, p.player_number, s.name AS sponsor_name
         FROM players p LEFT JOIN sponsors s ON s.id = p.sponsor_id
         WHERE p.tournament_id = ? AND p.registration_status = 'confirmed' ORDER BY p.name"
    );
    $players->execute([$tournamentId]);
    $results = $db->prepare("SELECT COUNT(*) FROM matches WHERE tournament_id = ? AND winner_id IS NOT NULL AND (result_type IS NULL OR result_type <> 'bye')");
    $results->execute([$tournamentId]);
    return [
        'draw' => [
            'id' => $draw ? (int)$draw['id'] : null,
            'status' => $sizeMismatch ? 'draft' : ($draw['status'] ?? 'draft'),
            'bracket_size' => $capacity,
            'published_at' => $sizeMismatch ? null : ($draw['published_at'] ?? null),
            'updated_at' => $draw['updated_at'] ?? null,
            // Every save must send the version it was based on (0 while no draw exists yet).
            'version' => $draw ? (int)$draw['version'] : 0,
            'results_count' => (int)$results->fetchColumn(),
            'tournament_name' => $edition['name'],
        ],
        'slots' => $slots,
        'players' => $players->fetchAll(),
    ];
}

function matchesPayload(PDO $db, int $tournamentId): array
{
    $statement = $db->prepare(
        'SELECT m.id, m.round_number, m.bracket_position, m.player_one_id, m.player_two_id,
                m.player_one_is_bye, m.player_two_is_bye, m.winner_id, m.result_type, m.next_match_id, m.next_match_slot,
                m.court_id, m.scheduled_at, m.duration_minutes, m.status, m.completed_at,
                p1.name AS player_one_name, p1.player_number AS player_one_number, p1.registration_status AS player_one_status,
                p2.name AS player_two_name, p2.player_number AS player_two_number, p2.registration_status AS player_two_status,
                w.name AS winner_name, c.name AS court_name
         FROM matches m
         LEFT JOIN players p1 ON p1.id = m.player_one_id
         LEFT JOIN players p2 ON p2.id = m.player_two_id
         LEFT JOIN players w ON w.id = m.winner_id
         LEFT JOIN courts c ON c.id = m.court_id
         WHERE m.tournament_id = ? ORDER BY m.round_number, m.bracket_position'
    );
    $statement->execute([$tournamentId]);
    $matches = array_map(static function (array $match): array {
        foreach (['id', 'round_number', 'bracket_position', 'duration_minutes'] as $field) $match[$field] = (int)$match[$field];
        foreach (['player_one_id', 'player_two_id', 'winner_id', 'next_match_id', 'court_id', 'player_one_number', 'player_two_number'] as $field) {
            $match[$field] = $match[$field] !== null ? (int)$match[$field] : null;
        }
        $match['player_one_is_bye'] = (bool)$match['player_one_is_bye'];
        $match['player_two_is_bye'] = (bool)$match['player_two_is_bye'];
        // A player who withdrew after the draw was published stays in the bracket; their next
        // undecided match is flagged so staff record a walkover.
        $withdrawn = static fn(?string $status): bool => in_array($status, ['cancelled', 'refunded'], true);
        $match['player_one_withdrawn'] = $match['player_one_id'] !== null && $withdrawn($match['player_one_status']);
        $match['player_two_withdrawn'] = $match['player_two_id'] !== null && $withdrawn($match['player_two_status']);
        $match['needs_walkover'] = $match['winner_id'] === null && ($match['player_one_withdrawn'] || $match['player_two_withdrawn']);
        unset($match['player_one_status'], $match['player_two_status']);
        return $match;
    }, $statement->fetchAll());
    return [
        'matches' => $matches,
        'round_count' => $matches ? max(array_column($matches, 'round_number')) : 0,
        'results_open' => resultsClosedReason($db, $tournamentId) === null,
    ];
}

function publicTournamentPagePayload(PDO $db, array $tournament): array
{
    $tournamentId = (int)$tournament['id'];
    $occupied = occupiedRegistrationSpots($db, $tournamentId);
    $sponsorReserved = reservedSponsorSpots($db, $tournamentId);
    $confirmed = $db->prepare("SELECT COUNT(*) FROM players WHERE tournament_id = ? AND registration_status = 'confirmed'");
    $confirmed->execute([$tournamentId]);
    $activeCourts = $db->prepare('SELECT COUNT(*) FROM courts WHERE tournament_id = ? AND is_active = 1');
    $activeCourts->execute([$tournamentId]);
    $tournamentPayload = publicTournament($tournament);
    $tournamentPayload['confirmed_players'] = (int)$confirmed->fetchColumn();
    $tournamentPayload['active_courts'] = (int)$activeCourts->fetchColumn();
    $tournamentPayload['sponsor_reserved_spots'] = $sponsorReserved;
    $tournamentPayload['public_spots_available'] = max(0, (int)$tournament['capacity'] - $occupied - $sponsorReserved);
    $tournamentPayload['registration_full'] = $tournamentPayload['public_spots_available'] === 0;
    $tournamentPayload['registration_available'] = $tournament['status'] === 'registration'
        && !$tournamentPayload['registration_full']
        && new DateTimeImmutable($tournament['registration_deadline_at'], new DateTimeZone($tournament['timezone'])) > new DateTimeImmutable('now', new DateTimeZone($tournament['timezone']));
    $drawStatement = $db->prepare("SELECT status, published_at FROM draws WHERE tournament_id = ? LIMIT 1");
    $drawStatement->execute([$tournamentId]);
    $draw = $drawStatement->fetch();
    $published = $draw && $draw['status'] === 'published';

    $matches = [];
    if ($published) {
        $statement = $db->prepare(
            "SELECT m.id, m.round_number, m.bracket_position, m.scheduled_at, m.duration_minutes, m.status, m.completed_at,
                    c.name AS court_name,
                    p1.name AS player_one_name, p1.player_number AS player_one_number,
                    p2.name AS player_two_name, p2.player_number AS player_two_number,
                    w.name AS winner_name, w.player_number AS winner_number, m.result_type,
                    CASE WHEN m.winner_id = m.player_one_id THEN 'one' WHEN m.winner_id = m.player_two_id THEN 'two' ELSE NULL END AS winner_side
             FROM matches m
             LEFT JOIN courts c ON c.id = m.court_id
             LEFT JOIN players p1 ON p1.id = m.player_one_id
             LEFT JOIN players p2 ON p2.id = m.player_two_id
             LEFT JOIN players w ON w.id = m.winner_id
             WHERE m.tournament_id = ? ORDER BY m.round_number, m.bracket_position"
        );
        $statement->execute([$tournamentId]);
        $matches = array_map(static function (array $match): array {
            foreach (['id', 'round_number', 'bracket_position', 'duration_minutes'] as $field) $match[$field] = (int)$match[$field];
            foreach (['player_one_number', 'player_two_number', 'winner_number'] as $field) {
                $match[$field] = $match[$field] !== null ? (int)$match[$field] : null;
            }
            return $match;
        }, $statement->fetchAll());
    }

    $items = $db->prepare(
        'SELECT si.id, si.item_type, si.title, si.starts_at, si.duration_minutes, si.is_tournament_wide, c.name AS court_name
         FROM schedule_items si LEFT JOIN courts c ON c.id = si.court_id
         WHERE si.tournament_id = ? ORDER BY si.starts_at, si.sort_order, si.id'
    );
    $items->execute([$tournamentId]);
    $scheduleItems = array_map(static function (array $item): array {
        $item['id'] = (int)$item['id'];
        $item['duration_minutes'] = (int)$item['duration_minutes'];
        $item['is_tournament_wide'] = (bool)$item['is_tournament_wide'];
        return $item;
    }, $items->fetchAll());

    $sponsors = $db->prepare(
        'SELECT s.id, s.name, s.website_url, s.logo_path, st.name AS tier_name
         FROM sponsors s LEFT JOIN sponsor_tiers st ON st.id = s.tier_id
         WHERE s.tournament_id = ? AND s.is_active = 1 AND s.show_on_public_pages = 1
         ORDER BY st.sort_order, s.sort_order, s.name'
    );
    $sponsors->execute([$tournamentId]);
    $publicSponsors = array_map(static function (array $sponsor): array {
        $sponsor['id'] = (int)$sponsor['id'];
        $sponsor['logo_url'] = publicAssetUrl($sponsor['logo_path']);
        unset($sponsor['logo_path']);
        return $sponsor;
    }, $sponsors->fetchAll());

    return [
        'tournament' => $tournamentPayload,
        'draw' => ['published' => (bool)$published, 'published_at' => $draw['published_at'] ?? null],
        'round_count' => (int)round(log((int)$tournament['capacity'], 2)),
        'matches' => $matches,
        'schedule_items' => $scheduleItems,
        'sponsors' => $publicSponsors,
    ];
}

/**
 * Later matches that lose a player (and possibly a result) when $match's winner changes or is cleared.
 * Shared by the correction preview and by the actual clear, so the preview is always what happens.
 *
 * @return list<array{id:int, round_number:int, bracket_position:int, slot:string, clears_result:bool}>
 */
function downstreamImpact(PDO $db, array $match, bool $lock): array
{
    $impact = [];
    $statement = $db->prepare('SELECT * FROM matches WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''));
    $current = $match;
    while ($current['next_match_id'] !== null && $current['next_match_slot'] !== null) {
        $statement->execute([(int)$current['next_match_id']]);
        $next = $statement->fetch();
        if (!$next) break;
        $slot = $current['next_match_slot'] === 'player_two' ? 'player_two_id' : 'player_one_id';
        $impact[] = [
            'id' => (int)$next['id'],
            'round_number' => (int)$next['round_number'],
            'bracket_position' => (int)$next['bracket_position'],
            'slot' => $slot,
            'clears_result' => $next['winner_id'] !== null,
        ];
        if ($next['winner_id'] === null) break;
        $current = $next;
    }
    return $impact;
}

function clearDownstreamResult(PDO $db, array $match, int $userId): array
{
    $impact = downstreamImpact($db, $match, true);
    foreach ($impact as $entry) {
        $db->prepare("UPDATE matches SET {$entry['slot']} = NULL, winner_id = NULL, result_type = NULL, completed_at = NULL,
            status = IF(scheduled_at IS NULL, 'draft', 'scheduled'), updated_by = ? WHERE id = ?")->execute([$userId, $entry['id']]);
    }
    return $impact;
}

/** Why results cannot be changed for this edition right now, or null when they can. */
function resultsClosedReason(PDO $db, int $tournamentId): ?string
{
    $statement = $db->prepare('SELECT t.status, d.status AS draw_status FROM tournaments t LEFT JOIN draws d ON d.tournament_id = t.id WHERE t.id = ? LIMIT 1');
    $statement->execute([$tournamentId]);
    $row = $statement->fetch();
    if (!$row) return 'Toernooi niet gevonden.';
    if ($row['draw_status'] !== 'published') return 'De loting is niet gepubliceerd; uitslagen kunnen nog niet worden ingevoerd.';
    if (in_array($row['status'], ['completed', 'archived'], true)) return 'Dit toernooi is afgerond; uitslagen kunnen niet meer worden gewijzigd.';
    return null;
}

/** Locks a match for a result change and checks everything the winner, walkover and clear routes share. */
function lockMatchForResult(PDO $db, int $matchId, array $data): array
{
    if (!array_key_exists('expected_winner_id', $data)) Http::json(['error' => 'expected_winner_id ontbreekt.'], 422);
    $expected = $data['expected_winner_id'] === null ? null : (int)$data['expected_winner_id'];
    $db->beginTransaction();
    $statement = $db->prepare('SELECT * FROM matches WHERE id = ? FOR UPDATE');
    $statement->execute([$matchId]);
    $match = $statement->fetch();
    if (!$match) {
        $db->rollBack();
        Http::json(['error' => 'Wedstrijd niet gevonden.'], 404);
    }
    $reason = resultsClosedReason($db, (int)$match['tournament_id']);
    if ($reason !== null) {
        $db->rollBack();
        Http::json(['error' => $reason] + matchesPayload($db, (int)$match['tournament_id']), 409);
    }
    if ((bool)$match['player_one_is_bye'] || (bool)$match['player_two_is_bye']) {
        $db->rollBack();
        Http::json(['error' => 'Deze wedstrijd is door een bye beslist en kan niet worden gewijzigd.'] + matchesPayload($db, (int)$match['tournament_id']), 409);
    }
    $match['expected_winner_id'] = $expected;
    return $match;
}

function rejectStaleResult(PDO $db, array $match): never
{
    $db->rollBack();
    Http::json([
        'error' => 'Deze uitslag is intussen op een ander apparaat gewijzigd. Controleer de actuele stand en kies opnieuw.',
        'conflict' => true,
    ] + matchesPayload($db, (int)$match['tournament_id']), 409);
}

/**
 * A placed player was cancelled or refunded. In a draft draw their position is freed so the draw
 * can still be saved; after publish they stay in the bracket and their next undecided match is
 * flagged for a walkover (see matchesPayload).
 */
function withdrawFromDraw(PDO $db, int $playerId, int $tournamentId, int $userId): array
{
    $statement = $db->prepare('SELECT d.id, d.status, ds.position FROM draws d JOIN draw_slots ds ON ds.draw_id = d.id WHERE d.tournament_id = ? AND ds.player_id = ? LIMIT 1');
    $statement->execute([$tournamentId, $playerId]);
    $placement = $statement->fetch();
    if (!$placement) return [];
    $position = (int)$placement['position'];
    if ($placement['status'] === 'published') {
        $next = $db->prepare('SELECT id, round_number, bracket_position FROM matches WHERE tournament_id = ? AND winner_id IS NULL AND (player_one_id = ? OR player_two_id = ?) ORDER BY round_number LIMIT 1');
        $next->execute([$tournamentId, $playerId, $playerId]);
        $match = $next->fetch();
        if ($match) Audit::record($db, 'match.walkover_needed', 'match', (int)$match['id'], $userId, $tournamentId, ['player_id' => $playerId]);
        return ['draw_position' => $position, 'walkover_match_id' => $match ? (int)$match['id'] : null];
    }
    $db->prepare('DELETE FROM draw_slots WHERE draw_id = ? AND player_id = ?')->execute([(int)$placement['id'], $playerId]);
    $db->prepare('UPDATE draws SET version = version + 1 WHERE id = ?')->execute([(int)$placement['id']]);
    $db->prepare('UPDATE players SET player_number = NULL WHERE id = ?')->execute([$playerId]);
    Audit::record($db, 'draw.position_freed', 'draw', (int)$placement['id'], $userId, $tournamentId, ['player_id' => $playerId, 'position' => $position]);
    return ['freed_draw_position' => $position];
}

/**
 * Minutes of play since the last rest when a round is planned to start at $startsAt, so the
 * break cadence runs on across rounds. A rest is the end of a tournament-wide item (such as a
 * break) or the start of the day; a gap without any planned match of at least one break length
 * counts as a rest too.
 */
function minutesSinceLastRest(PDO $db, int $tournamentId, int $round, string $startsAt, string $dayStart, int $breakDuration): int
{
    $start = strtotime($startsAt);
    $rest = strtotime($dayStart);
    $items = $db->prepare(
        'SELECT MAX(DATE_ADD(starts_at, INTERVAL duration_minutes MINUTE)) FROM schedule_items
         WHERE tournament_id = ? AND is_tournament_wide = 1 AND DATE_ADD(starts_at, INTERVAL duration_minutes MINUTE) <= ?'
    );
    $items->execute([$tournamentId, $startsAt]);
    $lastBreakEnd = $items->fetchColumn();
    if ($lastBreakEnd) $rest = max($rest, strtotime((string)$lastBreakEnd));
    $played = $db->prepare(
        'SELECT MAX(DATE_ADD(scheduled_at, INTERVAL duration_minutes MINUTE)) FROM matches
         WHERE tournament_id = ? AND round_number <> ? AND scheduled_at IS NOT NULL AND DATE_ADD(scheduled_at, INTERVAL duration_minutes MINUTE) <= ?'
    );
    $played->execute([$tournamentId, $round, $startsAt]);
    $lastPlayEnd = $played->fetchColumn();
    // Nothing played before this round, or a pause at least as long as a break: start fresh.
    if (!$lastPlayEnd || $start - strtotime((string)$lastPlayEnd) >= $breakDuration * 60) return 0;
    return max(0, intdiv($start - $rest, 60));
}

function schedulePayload(PDO $db, int $tournamentId): array
{
    $tournament = $db->prepare('SELECT starts_at, break_every_minutes, break_duration_minutes FROM tournaments WHERE id = ? LIMIT 1');
    $tournament->execute([$tournamentId]);
    $settings = $tournament->fetch();
    if (!$settings) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
    $courts = $db->prepare('SELECT id, tournament_id, name, surface, is_active, sort_order FROM courts WHERE tournament_id = ? ORDER BY sort_order, name');
    $courts->execute([$tournamentId]);
    $items = $db->prepare(
        'SELECT si.id, si.tournament_id, si.court_id, c.name AS court_name, si.item_type, si.title, si.starts_at,
                si.duration_minutes, si.is_tournament_wide, si.is_automatic
         FROM schedule_items si LEFT JOIN courts c ON c.id = si.court_id
         WHERE si.tournament_id = ? ORDER BY si.starts_at, si.sort_order, si.id'
    );
    $items->execute([$tournamentId]);
    $payload = matchesPayload($db, $tournamentId);
    $scheduleItems = array_map(static function (array $item): array {
        $item['id'] = (int)$item['id'];
        $item['tournament_id'] = (int)$item['tournament_id'];
        $item['court_id'] = $item['court_id'] !== null ? (int)$item['court_id'] : null;
        $item['duration_minutes'] = (int)$item['duration_minutes'];
        $item['is_tournament_wide'] = (bool)$item['is_tournament_wide'];
        $item['is_automatic'] = (bool)$item['is_automatic'];
        return $item;
    }, $items->fetchAll());
    $payload['items'] = $scheduleItems;
    $payload['courts'] = array_map(static function (array $court): array {
        foreach (['id', 'tournament_id', 'sort_order'] as $field) $court[$field] = (int)$court[$field];
        $court['is_active'] = (int)$court['is_active'];
        return $court;
    }, $courts->fetchAll());
    $payload['tournament'] = [
        'starts_at' => $settings['starts_at'],
        'break_every_minutes' => (int)$settings['break_every_minutes'],
        'break_duration_minutes' => (int)$settings['break_duration_minutes'],
    ];
    $payload['round_default_starts'] = roundDefaultStarts($payload['matches'], (string)$settings['starts_at'], (int)$payload['round_count']);
    $payload['conflicts'] = scheduleConflicts($payload['matches'], $scheduleItems);
    return $payload;
}

/**
 * Proposed start per round for "Plan nu": the end of the last planned match of the previous
 * round, or the tournament start when that round has nothing planned (round 1 always).
 *
 * @return array<int, string> round number => 'Y-m-d H:i:s'
 */
function roundDefaultStarts(array $matches, string $tournamentStart, int $roundCount): array
{
    $ends = [];
    foreach ($matches as $match) {
        if ($match['scheduled_at'] === null) continue;
        $end = strtotime((string)$match['scheduled_at']) + (int)$match['duration_minutes'] * 60;
        $ends[(int)$match['round_number']] = max($ends[(int)$match['round_number']] ?? 0, $end);
    }
    $defaults = [];
    for ($round = 1; $round <= max(1, $roundCount); $round++) {
        $defaults[$round] = isset($ends[$round - 1]) ? date('Y-m-d H:i:s', $ends[$round - 1]) : $tournamentStart;
    }
    return $defaults;
}

/**
 * Every scheduling conflict, not only neighbours: overlapping entries on a court, matches during a
 * tournament-wide item (such as a break), overlapping matches of one known player, and matches
 * that start before a feeder match (the match whose winner plays in it) has ended. Conflicts are
 * warnings; nothing is blocked.
 *
 * @return list<array{type: string, message: string}>
 */
function scheduleConflicts(array $matches, array $items): array
{
    $interval = static fn(string $start, int $minutes, string $label): array => [
        'start' => strtotime($start), 'end' => strtotime($start) + $minutes * 60, 'label' => $label,
    ];
    $matchLabel = static fn(array $match): string => "Ronde {$match['round_number']} · W{$match['bracket_position']}";
    // Interval sweep: sort by start and keep the entries that are still running.
    $overlaps = static function (array $entries): array {
        usort($entries, static fn(array $a, array $b): int => [$a['start'], $a['end']] <=> [$b['start'], $b['end']]);
        $pairs = [];
        $running = [];
        foreach ($entries as $entry) {
            $running = array_values(array_filter($running, static fn(array $other): bool => $other['end'] > $entry['start']));
            foreach ($running as $other) $pairs[] = [$other, $entry];
            $running[] = $entry;
        }
        return $pairs;
    };

    $conflicts = [];
    $byCourt = [];
    $byPlayer = [];
    $scheduled = [];
    foreach ($matches as $match) {
        if ($match['scheduled_at'] === null) continue;
        $entry = $interval((string)$match['scheduled_at'], (int)$match['duration_minutes'], $matchLabel($match));
        $scheduled[(int)$match['id']] = $entry + ['match' => $match];
        if ($match['court_id'] !== null) $byCourt[(int)$match['court_id']][] = $entry;
        foreach ([$match['player_one_id'], $match['player_two_id']] as $playerId) {
            if ($playerId !== null) $byPlayer[(int)$playerId][] = $entry;
        }
    }
    $wide = [];
    foreach ($items as $item) {
        $entry = $interval((string)$item['starts_at'], (int)$item['duration_minutes'], (string)$item['title']);
        if ($item['is_tournament_wide']) $wide[] = $entry;
        elseif ($item['court_id'] !== null) $byCourt[(int)$item['court_id']][] = $entry;
    }

    foreach ($byCourt as $courtId => $entries) {
        foreach ($overlaps($entries) as [$first, $second]) {
            $conflicts[] = ['type' => 'court', 'court_id' => $courtId, 'message' => "{$first['label']} overlapt met {$second['label']} op dezelfde baan."];
        }
    }
    foreach ($scheduled as $entry) {
        foreach ($wide as $block) {
            if ($entry['start'] < $block['end'] && $block['start'] < $entry['end']) {
                $conflicts[] = ['type' => 'break', 'match_id' => (int)$entry['match']['id'], 'message' => "{$entry['label']} valt tijdens {$block['label']}."];
            }
        }
    }
    foreach ($byPlayer as $playerId => $entries) {
        foreach ($overlaps($entries) as [$first, $second]) {
            $conflicts[] = ['type' => 'player', 'player_id' => $playerId, 'message' => "Een speler staat tegelijk gepland voor {$first['label']} en {$second['label']}."];
        }
    }
    foreach ($scheduled as $feeder) {
        $nextId = $feeder['match']['next_match_id'];
        if ($nextId === null || !isset($scheduled[(int)$nextId])) continue;
        $next = $scheduled[(int)$nextId];
        if ($next['start'] < $feeder['end']) {
            $conflicts[] = ['type' => 'feeder', 'match_id' => (int)$nextId, 'message' => "{$next['label']} begint voordat {$feeder['label']} is afgelopen."];
        }
    }
    return $conflicts;
}


function scheduleDateTime(mixed $value): string
{
    $normalized = str_replace('T', ' ', trim((string)$value));
    $date = DateTimeImmutable::createFromFormat('Y-m-d H:i', substr($normalized, 0, 16));
    if (!$date) Http::json(['error' => 'Kies een geldige datum en tijd.'], 422);
    return $date->format('Y-m-d H:i:s');
}

function publicAssetUrl(?string $path): ?string
{
    return Urls::upload($path);
}

/** Random UUID v4, as Mollie recommends for idempotency keys. */
function uuid4(): string
{
    $bytes = random_bytes(16);
    $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
    $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
}

/** Maximum lengths of public form fields; longer input is a 422, never a database error. */
const PUBLIC_FIELD_LIMITS = [
    'name' => 150,
    'email' => 190,
    'phone' => 40,
    'date_of_birth' => 10,
    'knltb_number' => 40,
    'singles_rating' => 20,
    'doubles_rating' => 20,
    'entrance_song_query' => 255,
    'entrance_song_url' => 500,
    'invitation_token' => 64,
    'token' => 64,
];

function assertFieldLengths(array $data, array $fields): void
{
    foreach ($fields as $field) {
        if (!array_key_exists($field, $data) || $data[$field] === null) continue;
        $value = $data[$field];
        if (is_array($value) || is_object($value)) Http::json(['error' => "{$field} is ongeldig.", 'field' => $field], 422);
        $limit = PUBLIC_FIELD_LIMITS[$field];
        if (mb_strlen(trim((string)$value)) > $limit) Http::json(['error' => "{$field} mag maximaal {$limit} tekens bevatten.", 'field' => $field], 422);
    }
}

/** The newest payment of an active registration for this email in this edition, if any. */
function activeRegistration(PDO $db, int $tournamentId, string $email): ?array
{
    $statement = $db->prepare(
        "SELECT p.id AS player_id, p.registration_status,
                p.payment_reservation_expires_at IS NOT NULL AND p.payment_reservation_expires_at > NOW() AS reservation_active,
                py.id AS payment_id, py.status AS payment_status, py.provider_payment_id, py.checkout_url
         FROM players p
         LEFT JOIN payments py ON py.id = (SELECT MAX(id) FROM payments WHERE player_id = p.id)
         WHERE p.tournament_id = ? AND p.email = ? AND p.registration_status IN ('payment_pending','confirmed') LIMIT 1"
    );
    $statement->execute([$tournamentId, $email]);
    $row = $statement->fetch();
    return $row ?: null;
}

/**
 * The edition every public feed shows. One rule for /toernooi, /presentatie and the
 * registration page: the most recent edition that is open for registration or live; when there
 * is none, the most recent completed one, so results stay visible after the event.
 * (`tournament-editions` replaces this with an explicit active edition.)
 */
function publicEdition(PDO $db): ?array
{
    $tournament = $db->query(
        "SELECT * FROM tournaments WHERE status IN ('registration','live','completed')
         ORDER BY status = 'completed', starts_at DESC, id DESC LIMIT 1"
    )->fetch();
    return $tournament ?: null;
}

/**
 * Answers a public feed with an ETag. A client that sends the ETag of its current data in
 * If-None-Match gets 304 without a body when nothing changed. `no-cache` lets clients and
 * proxies keep the response but always revalidate it.
 */
function jsonWithEtag(array $payload): never
{
    $body = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $etag = '"' . substr(hash('sha256', (string)$body), 0, 32) . '"';
    header('Cache-Control: no-cache');
    header('ETag: ' . $etag);
    // Apache's compression may add a suffix such as -gzip to the ETag it sends on.
    $sent = array_map(
        static fn(string $tag): string => preg_replace('/-(gzip|br|deflate)"$/', '"', trim($tag)) ?? '',
        explode(',', (string)($_SERVER['HTTP_IF_NONE_MATCH'] ?? ''))
    );
    if (in_array($etag, $sent, true)) {
        http_response_code(304);
        exit;
    }
    http_response_code(200);
    echo $body;
    exit;
}

/** Returns an uploaded file, or answers 413 (too large) or 422 (missing or broken). */
function uploadedFile(string $field, int $maxBytes, string $tooLargeMessage, string $missingMessage): array
{
    $file = $_FILES[$field] ?? null;
    if ($file === null) {
        // Over post_max_size PHP drops the whole body, so the file is simply absent.
        $length = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
        if ($length > $maxBytes) Http::json(['error' => $tooLargeMessage], 413);
        Http::json(['error' => $missingMessage], 422);
    }
    $error = (int)($file['error'] ?? UPLOAD_ERR_NO_FILE);
    if ($error === UPLOAD_ERR_INI_SIZE || $error === UPLOAD_ERR_FORM_SIZE) Http::json(['error' => $tooLargeMessage], 413);
    if ($error !== UPLOAD_ERR_OK) Http::json(['error' => $missingMessage], 422);
    if ((int)$file['size'] > $maxBytes) Http::json(['error' => $tooLargeMessage], 413);
    return $file;
}

/** The edition's default slide duration (seconds). */
function defaultSlideSeconds(PDO $db, int $tournamentId): int
{
    $statement = $db->prepare('SELECT default_slide_seconds FROM tournaments WHERE id = ? LIMIT 1');
    $statement->execute([$tournamentId]);
    $seconds = $statement->fetchColumn();
    if ($seconds === false) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
    return (int)$seconds;
}

/** A slide duration between 3 and 300 seconds; empty means the given default. */
function slideDuration(mixed $value, int $default): int
{
    $seconds = ($value === null || $value === '') ? $default : (int)$value;
    return min(300, max(3, $seconds));
}

/** A sponsor slide must show an active sponsor of the same edition. */
function assertSlideSponsor(PDO $db, ?int $sponsorId, int $tournamentId): void
{
    $sponsor = $db->prepare('SELECT id FROM sponsors WHERE id = ? AND tournament_id = ? AND is_active = 1');
    $sponsor->execute([(int)$sponsorId, $tournamentId]);
    if (!$sponsor->fetch()) Http::json(['error' => 'Kies een actieve sponsor van dit toernooi.'], 422);
}

function presentationSlidesPayload(PDO $db, int $tournamentId, bool $activeOnly = false): array
{
    $statement = $db->prepare(
        'SELECT ps.id, ps.tournament_id, ps.type, ps.title, ps.content_json, ps.image_path, ps.sponsor_id,
                ps.duration_seconds, ps.sort_order, ps.is_active, s.name AS sponsor_name, s.logo_path AS sponsor_logo_path
         FROM presentation_slides ps LEFT JOIN sponsors s ON s.id = ps.sponsor_id
         WHERE ps.tournament_id = ?' . ($activeOnly ? " AND ps.is_active = 1 AND (ps.type <> 'sponsor' OR s.is_active = 1)" : '') . ' ORDER BY ps.sort_order, ps.id'
    );
    $statement->execute([$tournamentId]);
    return array_map(static function (array $slide): array {
        foreach (['id', 'tournament_id', 'duration_seconds', 'sort_order'] as $field) $slide[$field] = (int)$slide[$field];
        $slide['sponsor_id'] = $slide['sponsor_id'] !== null ? (int)$slide['sponsor_id'] : null;
        $slide['is_active'] = (bool)$slide['is_active'];
        $slide['content_json'] = $slide['content_json'] ? json_decode($slide['content_json'], true) : null;
        $slide['image_url'] = publicAssetUrl($slide['image_path']);
        $slide['sponsor_logo_url'] = publicAssetUrl($slide['sponsor_logo_path']);
        return $slide;
    }, $statement->fetchAll());
}

/**
 * Tells a player that staff added them: which edition, the privacy statement and terms that apply
 * (links from PRIVACY_URL and TERMS_URL when configured) and a manage link. Staff never accept
 * these on the player's behalf.
 */
function sendStaffAddedNotice(PDO $db, int $playerId, int $userId): string
{
    $statement = $db->prepare(
        'SELECT p.name, p.email, p.tournament_id, p.privacy_version, p.terms_version, t.name AS tournament_name
         FROM players p JOIN tournaments t ON t.id = p.tournament_id WHERE p.id = ? LIMIT 1'
    );
    $statement->execute([$playerId]);
    $player = $statement->fetch();
    $link = static function (string $variable, string $label, string $version): string {
        $url = trim((string)getenv($variable));
        $text = htmlspecialchars("{$label} (versie {$version})");
        return preg_match('#^https?://#i', $url) ? '<a href="' . htmlspecialchars($url) . '">' . $text . '</a>' : $text;
    };
    $manageUrl = Urls::frontend('/mijn-inschrijving?token=' . Auth::issuePlayerToken($db, $playerId));
    $html = '<h1>Je staat ingeschreven</h1>'
        . '<p>Hallo ' . htmlspecialchars((string)$player['name']) . ', de organisatie heeft je ingeschreven voor ' . htmlspecialchars((string)$player['tournament_name']) . '.</p>'
        . '<p>Op je deelname zijn de ' . $link('PRIVACY_URL', 'privacyverklaring', (string)$player['privacy_version'])
        . ' en de ' . $link('TERMS_URL', 'toernooivoorwaarden', (string)$player['terms_version']) . ' van toepassing. Heb je daar vragen over, of wil je niet meedoen? Neem dan contact op met de organisatie.</p>'
        . '<p><a href="' . htmlspecialchars($manageUrl) . '">Bekijk of wijzig je gegevens</a></p>'
        . '<p>Deze persoonlijke link is eenmalig te gebruiken en 30 minuten geldig. Daarna kun je op de inschrijfpagina een nieuwe link aanvragen.</p>';
    return sendTransactionalEmail($db, (int)$player['tournament_id'], $userId, 'staff_added_notice', (string)$player['email'], 'Je bent ingeschreven voor ' . $player['tournament_name'], $html, ['player_id' => $playerId]);
}

/** A sponsor website: empty, or an http(s) URL. Anything else (such as `javascript:`) is a 422. */
function sponsorWebsite(mixed $value): ?string
{
    $url = trim((string)($value ?? ''));
    if ($url === '') return null;
    $scheme = strtolower((string)parse_url($url, PHP_URL_SCHEME));
    if (strlen($url) > 500 || !filter_var($url, FILTER_VALIDATE_URL) || !in_array($scheme, ['http', 'https'], true)) {
        Http::json(['error' => 'Vul een geldig websiteadres in dat begint met https:// of http://.'], 422);
    }
    return $url;
}

/** Invoice amount in cents: empty means the package cost; otherwise 0 or more. */
function sponsorInvoiceCents(mixed $value): ?int
{
    if ($value === null || $value === '') return null;
    if (!is_numeric($value) || (int)$value < 0 || (int)$value > 100_000_000) Http::json(['error' => 'Vul een geldig factuurbedrag in.'], 422);
    return (int)$value;
}

/**
 * Sponsors whose confirmed players would exceed a lower allowance. Each row has the sponsor's
 * name, its assigned confirmed players and the new limit.
 */
function sponsorsOverAllowance(PDO $db, string $where, array $parameters, string $newLimitSql): array
{
    $statement = $db->prepare(
        "SELECT s.name, COUNT(p.id) AS assigned, {$newLimitSql} AS new_limit
         FROM sponsors s JOIN sponsor_tiers st ON st.id = s.tier_id
         LEFT JOIN players p ON p.sponsor_id = s.id AND p.registration_status = 'confirmed'
         WHERE {$where} GROUP BY s.id, s.name, st.included_players, s.player_limit_override
         HAVING assigned > new_limit"
    );
    $statement->execute($parameters);
    return $statement->fetchAll();
}

function assertSponsorPlayerCapacity(PDO $db, int $sponsorId, int $tournamentId, ?int $excludePlayerId = null): void
{
    $statement = $db->prepare(
        'SELECT COALESCE(s.player_limit_override, st.included_players) AS player_limit,
                (SELECT COUNT(*) FROM players p WHERE p.sponsor_id = s.id AND p.registration_status = \'confirmed\' AND (? IS NULL OR p.id <> ?)) AS player_count
         FROM sponsors s JOIN sponsor_tiers st ON st.id = s.tier_id
         WHERE s.id = ? AND s.tournament_id = ? AND s.is_active = 1 LIMIT 1'
    );
    $statement->execute([$excludePlayerId, $excludePlayerId, $sponsorId, $tournamentId]);
    $sponsor = $statement->fetch();
    if (!$sponsor) Http::json(['error' => 'De geselecteerde sponsor bestaat niet of is niet actief.'], 422);
    if ((int)$sponsor['player_count'] >= (int)$sponsor['player_limit']) Http::json(['error' => 'Het inbegrepen spelersaantal van deze sponsor is bereikt. Verhoog eerst de sponsoroverride.'], 409);
}

try {
    $db = Database::connect();

    if ($method === 'GET' && $path === '/api/spotify/search') {
        RateLimiter::check($db, 'spotify-search', Http::ip(), 30, 5);
        $query = trim((string)($_GET['q'] ?? ''));
        if (mb_strlen($query) < 2 || mb_strlen($query) > 100) Http::json(['error' => 'Vul minimaal 2 en maximaal 100 tekens in.'], 422);
        $clientId = trim((string)getenv('SPOTIFY_CLIENT_ID'));
        $clientSecret = trim((string)getenv('SPOTIFY_CLIENT_SECRET'));
        if ($clientId === '' || $clientSecret === '') Http::json(['error' => 'Spotify zoeken is nog niet geconfigureerd.'], 503);
        try {
            $token = spotifyRequest(spotifyUrl('SPOTIFY_ACCOUNTS_URL', 'https://accounts.spotify.com') . '/api/token', [
                'post' => true,
                'headers' => ['Authorization: Basic ' . base64_encode($clientId . ':' . $clientSecret), 'Content-Type: application/x-www-form-urlencoded'],
                'body' => 'grant_type=client_credentials',
            ]);
        } catch (RuntimeException $exception) {
            error_log('Spotify token failed: ' . $exception->getMessage());
            Http::json(['error' => 'Spotify is even niet bereikbaar. Vul je opkomstnummer zelf in.'], 503);
        }
        try {
            $accessToken = (string)($token['access_token'] ?? '');
            if ($accessToken === '') throw new RuntimeException('Spotify gaf geen toegangstoken terug.');
            $result = spotifyRequest(spotifyUrl('SPOTIFY_API_URL', 'https://api.spotify.com') . '/v1/search?' . http_build_query(['q' => $query, 'type' => 'track', 'limit' => 5, 'market' => 'NL']), [
                'headers' => ['Authorization: Bearer ' . $accessToken],
            ]);
        } catch (RuntimeException $exception) {
            error_log('Spotify search failed: ' . $exception->getMessage());
            Http::json(['error' => 'Spotify is even niet bereikbaar. Vul je opkomstnummer zelf in.'], 503);
        }
        $tracks = array_map(static fn(array $track): array => [
            'id' => (string)$track['id'],
            'title' => (string)$track['name'],
            'artists' => implode(', ', array_column($track['artists'] ?? [], 'name')),
            'album' => (string)($track['album']['name'] ?? ''),
            'image_url' => $track['album']['images'][2]['url'] ?? $track['album']['images'][0]['url'] ?? null,
            'spotify_url' => (string)($track['external_urls']['spotify'] ?? ''),
        ], $result['tracks']['items'] ?? []);
        Http::json(['tracks' => $tracks]);
    }

    if ($method === 'GET' && $path === '/api/health') {
        $db->query('SELECT 1');
        Http::json(['status' => 'ok', 'service' => 'matchpoint-api']);
    }

    if ($method === 'GET' && $path === '/api/public/tournament') {
        $tournament = publicEdition($db);
        if (!$tournament) Http::json(['error' => 'Er is momenteel geen actief toernooi.'], 404);
        $confirmed = $db->prepare("SELECT COUNT(*) FROM players WHERE tournament_id = ? AND registration_status = 'confirmed'");
        $confirmed->execute([(int)$tournament['id']]);
        $occupied = occupiedRegistrationSpots($db, (int)$tournament['id']);
        $sponsorReserved = reservedSponsorSpots($db, (int)$tournament['id']);
        $activeCourts = $db->prepare('SELECT COUNT(*) FROM courts WHERE tournament_id = ? AND is_active = 1');
        $activeCourts->execute([(int)$tournament['id']]);
        $payload = publicTournament($tournament);
        $payload['confirmed_players'] = (int)$confirmed->fetchColumn();
        $payload['active_courts'] = (int)$activeCourts->fetchColumn();
        $payload['sponsor_reserved_spots'] = $sponsorReserved;
        $payload['public_spots_available'] = max(0, $payload['capacity'] - $occupied - $sponsorReserved);
        $payload['registration_full'] = $payload['public_spots_available'] === 0;
        $payload['registration_available'] = $tournament['status'] === 'registration'
            && !$payload['registration_full']
            && new DateTimeImmutable($tournament['registration_deadline_at'], new DateTimeZone($tournament['timezone'])) > new DateTimeImmutable('now', new DateTimeZone($tournament['timezone']));
        Http::json(['tournament' => $payload]);
    }

    if ($method === 'POST' && $path === '/api/auth/login') {
        $data = Http::input();
        Http::json(['user' => Auth::login($db, (string)($data['email'] ?? ''), (string)($data['password'] ?? ''))]);
    }

    if ($method === 'POST' && $path === '/api/auth/password-reset/request') {
        $data = Http::input();
        $email = strtolower(trim((string)($data['email'] ?? '')));
        RateLimiter::check($db, 'staff-password-reset-ip', Http::ip(), 5, 30);
        // Per address the limit is soft: beyond it no mail is sent, but the answer stays 202, so
        // nobody can lock the owner out with an error or learn whether the address exists.
        $mailAllowed = RateLimiter::allow($db, 'staff-password-reset-email', $email, 3, 30);

        if ($mailAllowed && filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $statement = $db->prepare('SELECT id, name, email FROM users WHERE email = ? AND is_active = 1 LIMIT 1');
            $statement->execute([$email]);
            $account = $statement->fetch();
            if ($account) {
                $token = bin2hex(random_bytes(32));
                $expiresAt = (new DateTimeImmutable('+30 minutes'))->format('Y-m-d H:i:s');
                $db->beginTransaction();
                $db->prepare('UPDATE staff_password_resets SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL')
                    ->execute([(int)$account['id']]);
                $db->prepare('INSERT INTO staff_password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
                    ->execute([(int)$account['id'], hash('sha256', $token), $expiresAt]);
                $resetId = (int)$db->lastInsertId();
                $db->commit();

                $resetUrl = Urls::frontend('/beheer/wachtwoord-herstellen?token=' . $token);
                $html = '<h1>Nieuw wachtwoord instellen</h1><p>Hallo ' . htmlspecialchars($account['name']) . ', er is gevraagd om het wachtwoord van je Matchpoint-account te herstellen.</p><p><a href="' . htmlspecialchars($resetUrl) . '">Stel een nieuw wachtwoord in</a></p><p>Deze eenmalige link is 30 minuten geldig. Heb je dit niet aangevraagd? Dan hoef je niets te doen.</p>';
                $mailStatus = sendTransactionalEmail($db, null, null, 'staff_password_reset', $account['email'], 'Herstel je Matchpoint-wachtwoord', $html, ['password_reset_id' => $resetId, 'expires_at' => $expiresAt]);
                Audit::record($db, 'auth.password_reset_requested', 'user', (int)$account['id'], null, null, ['mail_status' => $mailStatus]);
            }
        }
        Http::json(['sent' => true], 202);
    }

    if ($method === 'GET' && $path === '/api/auth/password-reset') {
        RateLimiter::check($db, 'staff-token-check', Http::ip(), 20, 15);
        $token = (string)($_GET['token'] ?? '');
        if (strlen($token) !== 64 || !ctype_xdigit($token)) Http::json(['error' => 'Deze herstellink is ongeldig of verlopen.'], 410);
        $statement = $db->prepare('SELECT id FROM staff_password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW() LIMIT 1');
        $statement->execute([hash('sha256', $token)]);
        if (!$statement->fetch()) Http::json(['error' => 'Deze herstellink is ongeldig of verlopen.'], 410);
        Http::json(['valid' => true]);
    }

    if ($method === 'POST' && $path === '/api/auth/password-reset/complete') {
        RateLimiter::check($db, 'staff-token-check', Http::ip(), 20, 15);
        $data = Http::input();
        $token = (string)($data['token'] ?? '');
        $password = (string)($data['password'] ?? '');
        if (strlen($token) !== 64 || !ctype_xdigit($token)) Http::json(['error' => 'Deze herstellink is ongeldig of verlopen.'], 410);
        if (strlen($password) < 12) Http::json(['error' => 'Kies een wachtwoord van minimaal 12 tekens.'], 422);
        RateLimiter::check($db, 'staff-password-reset-complete', Http::ip(), 8, 30);

        $db->beginTransaction();
        $statement = $db->prepare('SELECT spr.id, spr.user_id, u.name, u.email FROM staff_password_resets spr JOIN users u ON u.id = spr.user_id WHERE spr.token_hash = ? AND spr.used_at IS NULL AND spr.expires_at > NOW() AND u.is_active = 1 LIMIT 1 FOR UPDATE');
        $statement->execute([hash('sha256', $token)]);
        $reset = $statement->fetch();
        if (!$reset) {
            $db->rollBack();
            Http::json(['error' => 'Deze herstellink is ongeldig of verlopen.'], 410);
        }
        $db->prepare('UPDATE users SET password_hash = ? WHERE id = ? AND is_active = 1')
            ->execute([password_hash($password, PASSWORD_DEFAULT), (int)$reset['user_id']]);
        $db->prepare('UPDATE staff_password_resets SET used_at = NOW() WHERE id = ?')
            ->execute([(int)$reset['id']]);
        $db->prepare('DELETE FROM user_sessions WHERE user_id = ?')->execute([(int)$reset['user_id']]);
        Audit::record($db, 'auth.password_reset_completed', 'user', (int)$reset['user_id'], (int)$reset['user_id']);
        $db->commit();
        // Tell the owner, so a reset they did not ask for does not go unnoticed. No link or token.
        $changedHtml = '<h1>Wachtwoord gewijzigd</h1><p>Hallo ' . htmlspecialchars((string)$reset['name']) . ', het wachtwoord van je Matchpoint-account is zojuist gewijzigd en je bent op alle apparaten uitgelogd.</p><p>Heb je dit niet zelf gedaan? Neem dan direct contact op met een Administrator van het toernooi.</p>';
        sendTransactionalEmail($db, null, (int)$reset['user_id'], 'staff_password_changed', (string)$reset['email'], 'Je Matchpoint-wachtwoord is gewijzigd', $changedHtml, ['user_id' => (int)$reset['user_id']]);
        Http::json(['reset' => true]);
    }

    if ($method === 'GET' && $path === '/api/auth/me') {
        Http::json(['user' => Auth::current($db)]);
    }

    if ($method === 'POST' && $path === '/api/auth/logout') {
        $user = Auth::current($db);
        Auth::verifyCsrf($user);
        Audit::record($db, 'auth.logout', 'user', $user['id'], $user['id']);
        Auth::logout($db);
        Http::json(['logged_out' => true]);
    }

    if ($method === 'POST' && $path === '/api/auth/invitations') {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $data = Http::input();
        $name = trim((string)($data['name'] ?? ''));
        $email = strtolower(trim((string)($data['email'] ?? '')));
        $role = (string)($data['role'] ?? 'host');
        if ($name === '' || !filter_var($email, FILTER_VALIDATE_EMAIL) || !in_array($role, ['administrator', 'host'], true)) {
            Http::json(['error' => 'Naam, geldig e-mailadres en geldige rol zijn verplicht.'], 422);
        }
        $exists = $db->prepare('SELECT id FROM users WHERE email = ? LIMIT 1');
        $exists->execute([$email]);
        if ($exists->fetch()) Http::json(['error' => 'Er bestaat al een account met dit e-mailadres.'], 409);
        $db->prepare('DELETE FROM staff_invitations WHERE email = ? AND accepted_at IS NULL')->execute([$email]);
        $token = bin2hex(random_bytes(32));
        $expiresAt = (new DateTimeImmutable('+24 hours'))->format('Y-m-d H:i:s');
        $db->prepare(
            'INSERT INTO staff_invitations (invited_by, name, email, role, token_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
        )->execute([$user['id'], $name, $email, $role, hash('sha256', $token), $expiresAt]);
        $invitationId = (int)$db->lastInsertId();
        Audit::record($db, 'staff.invited', 'staff_invitation', $invitationId, $user['id'], null, ['email' => $email, 'role' => $role]);
        $acceptUrl = Urls::frontend('/beheer/uitnodiging?token=' . $token);
        $mailStatus = sendTransactionalEmail($db, null, (int)$user['id'], 'staff_invitation', $email, 'Uitnodiging voor Matchpoint Tournament', '<h1>Je bent uitgenodigd</h1><p>Hallo ' . htmlspecialchars($name) . ', maak je ' . ($role === 'administrator' ? 'Administrator' : 'Host') . '-account aan via <a href="' . htmlspecialchars($acceptUrl) . '">deze veilige link</a>. De link is 24 uur geldig.</p>', ['invitation_id' => $invitationId, 'role' => $role]);
        $response = ['invitation_id' => $invitationId, 'expires_at' => $expiresAt, 'email_status' => $mailStatus];
        if (in_array(getenv('APP_ENV'), ['local', 'testing'], true)) $response['accept_url'] = $acceptUrl;
        Http::json($response, 201);
    }

    if ($method === 'GET' && $path === '/api/admin/staff') {
        Auth::requireRole($db, ['administrator']);
        $users = $db->query(
            "SELECT u.id, u.name, u.email, u.role, u.is_active, u.last_login_at, u.created_at,
                    (SELECT COUNT(*) FROM user_sessions s WHERE s.user_id = u.id AND s.expires_at > NOW()) AS active_sessions
             FROM users u ORDER BY u.role, u.name"
        )->fetchAll();
        $invitations = $db->query("SELECT id, name, email, role, expires_at, created_at FROM staff_invitations WHERE accepted_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC")->fetchAll();
        Http::json(['users' => $users, 'invitations' => $invitations]);
    }

    if ($method === 'GET' && $path === '/api/admin/emails') {
        Auth::requireRole($db, ['administrator']);
        $tournamentId = max(1, (int)($_GET['tournament_id'] ?? 1));
        $statement = $db->prepare('SELECT id, message_type, recipient_email, subject, status, sent_at, created_at FROM email_messages WHERE tournament_id = ? ORDER BY created_at DESC LIMIT 100');
        $statement->execute([$tournamentId]);
        Http::json(['messages' => $statement->fetchAll()]);
    }

    if ($method === 'GET' && $path === '/api/admin/audit-log') {
        Auth::requireRole($db, ['administrator']);
        $page = max(1, (int)($_GET['page'] ?? 1));
        $perPage = min(100, max(10, (int)($_GET['per_page'] ?? 25)));
        $offset = ($page - 1) * $perPage;
        $action = trim((string)($_GET['action'] ?? ''));
        $entityType = trim((string)($_GET['entity_type'] ?? ''));
        $dateFrom = trim((string)($_GET['date_from'] ?? ''));
        $dateTo = trim((string)($_GET['date_to'] ?? ''));
        $tournamentId = isset($_GET['tournament_id']) ? max(1, (int)$_GET['tournament_id']) : null;

        if (strlen($action) > 100 || strlen($entityType) > 80) {
            Http::json(['error' => 'Het actie- of entiteitsfilter is ongeldig.'], 422);
        }
        foreach ([$dateFrom, $dateTo] as $date) {
            if ($date !== '') {
                $parsedDate = DateTimeImmutable::createFromFormat('!Y-m-d', $date);
                if (!$parsedDate || $parsedDate->format('Y-m-d') !== $date) {
                    Http::json(['error' => 'Gebruik een geldige datum in het formaat JJJJ-MM-DD.'], 422);
                }
            }
        }
        if ($dateFrom !== '' && $dateTo !== '' && $dateFrom > $dateTo) {
            Http::json(['error' => 'De begindatum mag niet na de einddatum liggen.'], 422);
        }

        $where = [];
        $parameters = [];
        if ($tournamentId !== null) {
            $where[] = 'a.tournament_id = ?';
            $parameters[] = $tournamentId;
        }
        if ($action !== '') {
            $where[] = 'a.action = ?';
            $parameters[] = $action;
        }
        if ($entityType !== '') {
            $where[] = 'a.entity_type = ?';
            $parameters[] = $entityType;
        }
        if ($dateFrom !== '') {
            $where[] = 'a.created_at >= ?';
            $parameters[] = $dateFrom . ' 00:00:00';
        }
        if ($dateTo !== '') {
            $where[] = 'a.created_at < DATE_ADD(?, INTERVAL 1 DAY)';
            $parameters[] = $dateTo . ' 00:00:00';
        }
        $whereSql = $where === [] ? '' : ' WHERE ' . implode(' AND ', $where);

        $countStatement = $db->prepare('SELECT COUNT(*) FROM audit_log a' . $whereSql);
        $countStatement->execute($parameters);
        $total = (int)$countStatement->fetchColumn();
        $pages = max(1, (int)ceil($total / $perPage));
        if ($page > $pages) {
            $page = $pages;
            $offset = ($page - 1) * $perPage;
        }

        $statement = $db->prepare(
            'SELECT a.id, a.tournament_id, a.user_id, u.name AS user_name, u.email AS user_email,
                    a.action, a.entity_type, a.entity_id, a.payload_json, a.ip_address, a.created_at
             FROM audit_log a
             LEFT JOIN users u ON u.id = a.user_id' . $whereSql . '
             ORDER BY a.created_at DESC, a.id DESC
             LIMIT ' . $perPage . ' OFFSET ' . $offset
        );
        $statement->execute($parameters);
        $entries = array_map(static function (array $entry): array {
            $entry['id'] = (int)$entry['id'];
            $entry['tournament_id'] = $entry['tournament_id'] === null ? null : (int)$entry['tournament_id'];
            $entry['user_id'] = $entry['user_id'] === null ? null : (int)$entry['user_id'];
            $entry['entity_id'] = $entry['entity_id'] === null ? null : (int)$entry['entity_id'];
            $entry['payload'] = $entry['payload_json'] === null ? null : json_decode($entry['payload_json'], true);
            unset($entry['payload_json']);
            return $entry;
        }, $statement->fetchAll());

        $optionWhere = $tournamentId === null ? '' : ' WHERE tournament_id = ?';
        $optionParameters = $tournamentId === null ? [] : [$tournamentId];
        $actionStatement = $db->prepare('SELECT DISTINCT action FROM audit_log' . $optionWhere . ' ORDER BY action');
        $actionStatement->execute($optionParameters);
        $entityStatement = $db->prepare('SELECT DISTINCT entity_type FROM audit_log' . $optionWhere . ' ORDER BY entity_type');
        $entityStatement->execute($optionParameters);

        Http::json([
            'entries' => $entries,
            'filters' => [
                'actions' => $actionStatement->fetchAll(PDO::FETCH_COLUMN),
                'entity_types' => $entityStatement->fetchAll(PDO::FETCH_COLUMN),
            ],
            'pagination' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'pages' => $pages,
            ],
        ]);
    }

    if ($method === 'POST' && $path === '/api/admin/emails/broadcast') {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $data = Http::input();
        $tournamentId = max(1, (int)($data['tournament_id'] ?? 1));
        $subject = trim((string)($data['subject'] ?? ''));
        $body = trim((string)($data['body'] ?? ''));
        $filter = (string)($data['filter'] ?? 'confirmed');
        $playerIds = array_values(array_unique(array_filter(array_map('intval', is_array($data['player_ids'] ?? null) ? $data['player_ids'] : []))));
        if ($subject === '' || $body === '') Http::json(['error' => 'Onderwerp en bericht zijn verplicht.'], 422);
        if (strlen($subject) > 255 || strlen($body) > 10000) Http::json(['error' => 'Het onderwerp of bericht is te lang.'], 422);
        $tournamentStatement = $db->prepare('SELECT name FROM tournaments WHERE id = ? LIMIT 1');
        $tournamentStatement->execute([$tournamentId]);
        $tournamentName = (string)($tournamentStatement->fetchColumn() ?: 'Matchpoint Tournament');
        $where = ["p.tournament_id = ?"];
        $parameters = [$tournamentId];
        if ($playerIds !== []) {
            // Exactly the players the Administrator previewed, and only active registrations of this
            // edition: a cancelled or hidden player in the selection is never mailed.
            $where[] = 'p.id IN (' . implode(',', array_fill(0, count($playerIds), '?')) . ')';
            $where[] = "p.registration_status IN ('confirmed','payment_pending')";
            $parameters = array_merge($parameters, $playerIds);
        }
        elseif ($filter === 'checked_in') $where[] = "p.checked_in_at IS NOT NULL AND p.registration_status = 'confirmed'";
        elseif ($filter === 'all') $where[] = "p.registration_status IN ('confirmed','payment_pending')";
        else $where[] = "p.registration_status = 'confirmed'";
        $recipients = $db->prepare('SELECT p.id, p.name, p.email FROM players p WHERE ' . implode(' AND ', $where) . ' ORDER BY p.name');
        $recipients->execute($parameters);
        $rows = $recipients->fetchAll();
        if ($rows === []) Http::json(['error' => 'Er zijn geen deelnemers binnen deze selectie.'], 422);
        if (count($rows) > 300) Http::json(['error' => 'Een verzending mag maximaal 300 ontvangers bevatten.'], 422);
        // A preview returns the final number of recipients without sending, for the confirm dialog.
        if (!empty($data['preview'])) Http::json(['recipients' => count($rows), 'preview' => true]);
        $counts = ['sent' => 0, 'queued' => 0, 'failed' => 0];
        foreach ($rows as $recipient) {
            $personalized = nl2br(htmlspecialchars(str_replace(['{naam}', '{toernooi}'], [$recipient['name'], $tournamentName], $body)));
            $status = sendTransactionalEmail($db, $tournamentId, (int)$user['id'], 'broadcast', $recipient['email'], $subject, '<div style="line-height:1.65">' . $personalized . '</div>', ['player_id' => (int)$recipient['id']]);
            $counts[$status] = ($counts[$status] ?? 0) + 1;
        }
        Audit::record($db, 'email.broadcast_sent', 'tournament', $tournamentId, $user['id'], $tournamentId, ['recipients' => count($rows), 'subject' => $subject, 'counts' => $counts]);
        Http::json(['recipients' => count($rows), 'counts' => $counts]);
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/staff/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $staffId = (int)$matches[1];
        $data = Http::input();
        // An explicit boolean only: a missing or malformed field must never deactivate anyone.
        if (!array_key_exists('is_active', $data) || !is_bool($data['is_active'])) {
            Http::json(['error' => 'Geef aan of het account actief moet zijn (is_active: true of false).'], 422);
        }
        $isActive = $data['is_active'];
        if ($staffId === (int)$user['id'] && !$isActive) {
            Http::json(['error' => 'Je kunt je eigen account niet deactiveren.'], 409);
        }
        $db->beginTransaction();
        $target = $db->prepare('SELECT id, role, is_active FROM users WHERE id = ? LIMIT 1 FOR UPDATE');
        $target->execute([$staffId]);
        $staff = $target->fetch();
        if (!$staff) {
            $db->rollBack();
            Http::json(['error' => 'Account niet gevonden.'], 404);
        }
        if (!$isActive && $staff['role'] === 'administrator' && (int)$staff['is_active'] === 1) {
            // Locks every active Administrator row, so two parallel deactivations cannot both pass.
            $admins = $db->query("SELECT id FROM users WHERE role = 'administrator' AND is_active = 1 FOR UPDATE")->fetchAll();
            if (count($admins) <= 1) {
                $db->rollBack();
                Http::json(['error' => 'Het laatste actieve Administrator-account kan niet worden gedeactiveerd.'], 409);
            }
        }
        $db->prepare('UPDATE users SET is_active = ? WHERE id = ?')->execute([$isActive ? 1 : 0, $staffId]);
        if (!$isActive) $db->prepare('DELETE FROM user_sessions WHERE user_id = ?')->execute([$staffId]);
        Audit::record($db, 'staff.status_changed', 'user', $staffId, $user['id'], null, ['is_active' => $isActive, 'role' => $staff['role']]);
        $db->commit();
        Http::json(['updated' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/staff/(\d+)/sessions$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $staffId = (int)$matches[1];
        $target = $db->prepare('SELECT id FROM users WHERE id = ? LIMIT 1');
        $target->execute([$staffId]);
        if (!$target->fetch()) Http::json(['error' => 'Account niet gevonden.'], 404);
        $revoke = $db->prepare('DELETE FROM user_sessions WHERE user_id = ?');
        $revoke->execute([$staffId]);
        Audit::record($db, 'staff.sessions_revoked', 'user', $staffId, $user['id'], null, ['sessions' => $revoke->rowCount()]);
        Http::json(['revoked' => $revoke->rowCount()]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/staff/invitations/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $invitationId = (int)$matches[1];
        $revoke = $db->prepare('DELETE FROM staff_invitations WHERE id = ? AND accepted_at IS NULL');
        $revoke->execute([$invitationId]);
        if ($revoke->rowCount() === 0) Http::json(['error' => 'Deze uitnodiging bestaat niet of is al geaccepteerd.'], 404);
        Audit::record($db, 'staff.invitation_revoked', 'staff_invitation', $invitationId, $user['id']);
        Http::json(['revoked' => true]);
    }

    if ($method === 'POST' && $path === '/api/auth/invitations/accept') {
        RateLimiter::check($db, 'staff-token-check', Http::ip(), 20, 15);
        $data = Http::input();
        $token = (string)($data['token'] ?? '');
        $password = (string)($data['password'] ?? '');
        if (strlen($token) !== 64 || strlen($password) < 12) {
            Http::json(['error' => 'De uitnodiging is ongeldig of het wachtwoord is korter dan 12 tekens.'], 422);
        }
        RateLimiter::check($db, 'accept-invitation', Http::ip(), 10, 15);
        $statement = $db->prepare(
            'SELECT * FROM staff_invitations WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > NOW() LIMIT 1'
        );
        $statement->execute([hash('sha256', $token)]);
        $invitation = $statement->fetch();
        if (!$invitation) Http::json(['error' => 'Deze uitnodiging is ongeldig of verlopen.'], 410);
        $db->beginTransaction();
        $db->prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
            ->execute([$invitation['name'], $invitation['email'], password_hash($password, PASSWORD_DEFAULT), $invitation['role']]);
        $userId = (int)$db->lastInsertId();
        $db->prepare('UPDATE staff_invitations SET accepted_at = NOW() WHERE id = ?')->execute([(int)$invitation['id']]);
        Audit::record($db, 'staff.invitation_accepted', 'user', $userId, $userId, null, ['role' => $invitation['role']]);
        $db->commit();
        Http::json(['accepted' => true], 201);
    }

    if ($method === 'GET' && $path === '/api/admin/tournaments') {
        Auth::requireRole($db, ['administrator']);
        $rows = $db->query('SELECT * FROM tournaments ORDER BY starts_at DESC')->fetchAll();
        Http::json(['tournaments' => array_map('adminTournament', $rows)]);
    }

    if ($method === 'GET' && preg_match('#^/api/admin/tournaments/(\d+)$#', $path, $matches)) {
        Auth::requireRole($db, ['administrator']);
        $statement = $db->prepare('SELECT * FROM tournaments WHERE id = ? LIMIT 1');
        $statement->execute([(int)$matches[1]]);
        $tournament = $statement->fetch();
        if (!$tournament) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
        Http::json(['tournament' => adminTournament($tournament)]);
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/tournaments/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $data = Http::input();
        $name = trim((string)($data['name'] ?? ''));
        $venueName = trim((string)($data['venue_name'] ?? ''));
        $venueAddress = trim((string)($data['venue_address'] ?? ''));
        $status = (string)($data['status'] ?? 'draft');
        $timezone = (string)($data['timezone'] ?? 'Europe/Amsterdam');
        $capacity = (int)($data['capacity'] ?? 256);
        $price = (int)($data['registration_price_cents'] ?? 0);
        $summaryEmail = strtolower(trim((string)($data['daily_summary_email'] ?? '')));
        $summaryTime = (string)($data['daily_summary_time'] ?? '18:00');
        if ($name === '' || $venueName === '' || $venueAddress === '') Http::json(['error' => 'Naam, locatie en adres zijn verplicht.'], 422);
        if (!in_array($status, ['draft', 'registration', 'live', 'completed', 'archived'], true)) Http::json(['error' => 'Ongeldige toernooistatus.'], 422);
        if (!in_array($timezone, DateTimeZone::listIdentifiers(), true)) Http::json(['error' => 'Ongeldige tijdzone.'], 422);
        $zone = new DateTimeZone($timezone);
        $startsAt = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', (string)($data['starts_at'] ?? ''), $zone);
        $deadline = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', (string)($data['registration_deadline_at'] ?? ''), $zone);
        if (!in_array($capacity, [32, 64, 128, 256], true)) Http::json(['error' => 'Kies een deelnemerslimiet van 32, 64, 128 of 256.'], 422);
        if (!$startsAt || !$deadline) Http::json(['error' => 'Vul een geldige toernooi- en inschrijfdatum in.'], 422);
        if ($deadline > $startsAt) Http::json(['error' => 'De inschrijfdeadline kan niet na de start van het toernooi liggen.'], 422);
        if ($price < 0 || $price > 100000) Http::json(['error' => 'Het inschrijfbedrag is ongeldig.'], 422);
        if ($summaryEmail !== '' && !filter_var($summaryEmail, FILTER_VALIDATE_EMAIL)) Http::json(['error' => 'Vul een geldig e-mailadres voor de dagrapportage in.'], 422);
        if (!preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/', $summaryTime)) Http::json(['error' => 'De tijd voor de dagrapportage is ongeldig.'], 422);
        $bounds = [
            'default_match_minutes' => [1, 60],
            'final_round_match_minutes' => [1, 60],
            'break_every_minutes' => [5, 240],
            'break_duration_minutes' => [1, 60],
            'default_slide_seconds' => [3, 300],
            'upcoming_match_count' => [1, 25],
        ];
        foreach ($bounds as $field => [$minimum, $maximum]) {
            $value = (int)($data[$field] ?? 0);
            if ($value < $minimum || $value > $maximum) Http::json(['error' => "De waarde voor {$field} is ongeldig."], 422);
        }
        $db->beginTransaction();
        $currentCapacityStatement = $db->prepare('SELECT capacity FROM tournaments WHERE id = ? LIMIT 1 FOR UPDATE');
        $currentCapacityStatement->execute([$tournamentId]);
        $previousCapacity = $currentCapacityStatement->fetchColumn();
        if ($previousCapacity === false) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
        if ((int)$previousCapacity !== $capacity) {
            $drawState = $db->prepare('SELECT status FROM draws WHERE tournament_id = ? LIMIT 1');
            $drawState->execute([$tournamentId]);
            if ($drawState->fetchColumn() === 'published') {
                Http::json(['error' => 'De deelnemerslimiet kan niet wijzigen zolang de loting gepubliceerd is.'], 409);
            }
            $confirmedPlayers = $db->prepare("SELECT COUNT(*) FROM players WHERE tournament_id = ? AND registration_status = 'confirmed'");
            $confirmedPlayers->execute([$tournamentId]);
            $needed = (int)$confirmedPlayers->fetchColumn() + reservedSponsorSpots($db, $tournamentId);
            if ($capacity < $needed) {
                Http::json(['error' => "Er zijn al {$needed} plekken bezet of voor sponsors gereserveerd. Kies een limiet van minimaal {$needed}."], 422);
            }
        }
        $quarterFinalRound = max(1, (int)round(log($capacity, 2)) - 2);
        $statement = $db->prepare(
            'UPDATE tournaments SET name = ?, status = ?, starts_at = ?, registration_deadline_at = ?, timezone = ?,
                venue_name = ?, venue_address = ?, capacity = ?, registration_price_cents = ?, default_match_minutes = ?,
                final_round_match_minutes = ?, final_round_starts_at = ?, break_every_minutes = ?, break_duration_minutes = ?,
                default_slide_seconds = ?, upcoming_match_count = ?, daily_summary_email = ?, daily_summary_time = ? WHERE id = ?'
        );
        $statement->execute([
            $name, $status, $startsAt->format('Y-m-d H:i:s'), $deadline->format('Y-m-d H:i:s'), $timezone,
            $venueName, $venueAddress, $capacity, $price, (int)$data['default_match_minutes'],
            (int)$data['final_round_match_minutes'], $quarterFinalRound, (int)$data['break_every_minutes'],
            (int)$data['break_duration_minutes'], (int)$data['default_slide_seconds'], (int)$data['upcoming_match_count'],
            $summaryEmail ?: null, $summaryTime . ':00', $tournamentId,
        ]);
        if ($statement->rowCount() === 0) {
            $exists = $db->prepare('SELECT id FROM tournaments WHERE id = ?');
            $exists->execute([$tournamentId]);
            if (!$exists->fetch()) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
        }
        if ((int)$previousCapacity !== $capacity) {
            $draw = $db->prepare('SELECT id FROM draws WHERE tournament_id = ? LIMIT 1');
            $draw->execute([$tournamentId]);
            $drawId = $draw->fetchColumn();
            if ($drawId !== false) {
                // Only reachable for a draft draw (checked above), so no matches exist.
                $db->prepare('DELETE FROM draw_slots WHERE draw_id = ? AND position > ?')->execute([(int)$drawId, $capacity]);
                $db->prepare('UPDATE draws SET bracket_size = ?, version = version + 1 WHERE id = ?')->execute([$capacity, (int)$drawId]);
                $db->prepare('UPDATE players SET player_number = NULL WHERE tournament_id = ?')->execute([$tournamentId]);
                $db->prepare('UPDATE players p JOIN draw_slots ds ON ds.player_id = p.id SET p.player_number = ds.position WHERE ds.draw_id = ?')->execute([(int)$drawId]);
                Audit::record($db, 'draw.capacity_changed', 'draw', (int)$drawId, $user['id'], $tournamentId, ['from' => (int)$previousCapacity, 'to' => $capacity]);
            }
        }
        Audit::record($db, 'tournament.settings_updated', 'tournament', $tournamentId, $user['id'], $tournamentId, ['status' => $status, 'capacity' => $capacity]);
        $db->commit();
        $updated = $db->prepare('SELECT * FROM tournaments WHERE id = ?');
        $updated->execute([$tournamentId]);
        Http::json(['tournament' => adminTournament($updated->fetch())]);
    }

    if ($method === 'GET' && preg_match('#^/api/admin/tournaments/(\d+)/courts$#', $path, $matches)) {
        Auth::requireRole($db, ['administrator']);
        $statement = $db->prepare('SELECT id, tournament_id, name, surface, is_active, sort_order FROM courts WHERE tournament_id = ? ORDER BY sort_order, name');
        $statement->execute([(int)$matches[1]]);
        Http::json(['courts' => $statement->fetchAll()]);
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/courts$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $data = Http::input();
        $name = trim((string)($data['name'] ?? ''));
        $surface = trim((string)($data['surface'] ?? ''));
        if ($name === '') Http::json(['error' => 'De baannaam is verplicht.'], 422);
        $tournament = $db->prepare('SELECT id FROM tournaments WHERE id = ? LIMIT 1');
        $tournament->execute([$tournamentId]);
        if (!$tournament->fetch()) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
        $duplicate = $db->prepare('SELECT id FROM courts WHERE tournament_id = ? AND name = ? LIMIT 1');
        $duplicate->execute([$tournamentId, $name]);
        if ($duplicate->fetch()) Http::json(['error' => 'Er bestaat al een baan met deze naam.'], 409);
        $order = $db->prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 FROM courts WHERE tournament_id = ?');
        $order->execute([$tournamentId]);
        $db->prepare('INSERT INTO courts (tournament_id, name, surface, sort_order) VALUES (?, ?, ?, ?)')->execute([$tournamentId, $name, $surface ?: null, (int)$order->fetchColumn()]);
        $courtId = (int)$db->lastInsertId();
        Audit::record($db, 'court.created', 'court', $courtId, $user['id'], $tournamentId, ['name' => $name]);
        Http::json(['court_id' => $courtId], 201);
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/courts/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $courtId = (int)$matches[1];
        $data = Http::input();
        $name = trim((string)($data['name'] ?? ''));
        $surface = trim((string)($data['surface'] ?? ''));
        $isActive = !array_key_exists('is_active', $data) || (bool)$data['is_active'];
        if ($name === '') Http::json(['error' => 'De baannaam is verplicht.'], 422);
        $current = $db->prepare('SELECT tournament_id FROM courts WHERE id = ? LIMIT 1');
        $current->execute([$courtId]);
        $court = $current->fetch();
        if (!$court) Http::json(['error' => 'Baan niet gevonden.'], 404);
        $duplicate = $db->prepare('SELECT id FROM courts WHERE tournament_id = ? AND name = ? AND id <> ? LIMIT 1');
        $duplicate->execute([(int)$court['tournament_id'], $name, $courtId]);
        if ($duplicate->fetch()) Http::json(['error' => 'Er bestaat al een baan met deze naam.'], 409);
        $db->prepare('UPDATE courts SET name = ?, surface = ?, is_active = ? WHERE id = ?')->execute([$name, $surface ?: null, $isActive ? 1 : 0, $courtId]);
        Audit::record($db, 'court.updated', 'court', $courtId, $user['id'], (int)$court['tournament_id'], ['name' => $name, 'is_active' => $isActive]);
        Http::json(['court_id' => $courtId, 'updated' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/courts/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $courtId = (int)$matches[1];
        $current = $db->prepare('SELECT tournament_id, name FROM courts WHERE id = ? LIMIT 1');
        $current->execute([$courtId]);
        $court = $current->fetch();
        if (!$court) Http::json(['error' => 'Baan niet gevonden.'], 404);
        $usage = $db->prepare('SELECT (SELECT COUNT(*) FROM matches WHERE court_id = ?) + (SELECT COUNT(*) FROM schedule_items WHERE court_id = ?)');
        $usage->execute([$courtId, $courtId]);
        if ((int)$usage->fetchColumn() > 0) Http::json(['error' => 'Deze baan wordt al gebruikt. Zet de baan op inactief in plaats van deze te verwijderen.'], 409);
        $db->prepare('DELETE FROM courts WHERE id = ?')->execute([$courtId]);
        Audit::record($db, 'court.deleted', 'court', $courtId, $user['id'], (int)$court['tournament_id'], ['name' => $court['name']]);
        Http::json(['court_id' => $courtId, 'deleted' => true]);
    }

    if ($method === 'GET' && preg_match('#^/api/admin/tournaments/(\d+)/draw$#', $path, $matches)) {
        Auth::requireRole($db, ['administrator']);
        Http::json(drawPayload($db, (int)$matches[1]));
    }

    if ($method === 'PUT' && preg_match('#^/api/admin/tournaments/(\d+)/draw$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $data = Http::input();
        $tournament = $db->prepare('SELECT id, capacity FROM tournaments WHERE id = ? LIMIT 1');
        $tournament->execute([$tournamentId]);
        $edition = $tournament->fetch();
        if (!$edition) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
        $capacity = (int)$edition['capacity'];
        $slots = $data['slots'] ?? null;
        if (!is_array($slots) || count($slots) !== $capacity) Http::json(['error' => "De loting moet exact {$capacity} posities bevatten."], 422);
        $normalized = [];
        $positions = [];
        $playerIds = [];
        foreach ($slots as $slot) {
            if (!is_array($slot)) Http::json(['error' => 'Een positie in de loting is ongeldig.'], 422);
            $position = (int)($slot['position'] ?? 0);
            $playerId = !empty($slot['player_id']) ? (int)$slot['player_id'] : null;
            $isBye = !empty($slot['is_bye']);
            if ($position < 1 || $position > $capacity || isset($positions[$position])) Http::json(['error' => 'De loting bevat een dubbele of ongeldige positie.'], 422);
            if ($playerId !== null && $isBye) Http::json(['error' => "Positie {$position} kan niet tegelijk een speler en een bye bevatten."], 422);
            if ($playerId !== null && isset($playerIds[$playerId])) Http::json(['error' => 'Een speler kan maar één keer in de loting staan.'], 422);
            $positions[$position] = true;
            if ($playerId !== null) $playerIds[$playerId] = true;
            $normalized[$position] = ['player_id' => $playerId, 'is_bye' => $isBye];
        }
        if (count($positions) !== $capacity) Http::json(['error' => 'Niet alle posities zijn aanwezig.'], 422);
        if ($playerIds !== []) {
            $placeholders = implode(',', array_fill(0, count($playerIds), '?'));
            $validPlayers = $db->prepare("SELECT COUNT(*) FROM players WHERE tournament_id = ? AND registration_status = 'confirmed' AND id IN ({$placeholders})");
            $validPlayers->execute(array_merge([$tournamentId], array_keys($playerIds)));
            if ((int)$validPlayers->fetchColumn() !== count($playerIds)) Http::json(['error' => 'De loting bevat een speler die niet (meer) betaald is.'], 422);
        }
        ksort($normalized);
        $basedOnVersion = isset($data['version']) && is_numeric($data['version']) ? (int)$data['version'] : null;
        if ($basedOnVersion === null) Http::json(['error' => 'De versie van de loting ontbreekt. Herlaad de pagina.'], 422);
        $db->beginTransaction();
        $existingDraw = $db->prepare('SELECT id, status, version FROM draws WHERE tournament_id = ? FOR UPDATE');
        $existingDraw->execute([$tournamentId]);
        $current = $existingDraw->fetch();
        if ($current && $current['status'] === 'published') {
            $db->rollBack();
            Http::json(['error' => 'De loting is gepubliceerd en kan niet meer worden gewijzigd. Reset de loting om opnieuw te beginnen.'] + drawPayload($db, $tournamentId), 409);
        }
        if ($basedOnVersion !== ($current ? (int)$current['version'] : 0)) {
            $db->rollBack();
            Http::json(['error' => 'Iemand anders heeft de loting intussen gewijzigd. De actuele indeling is opnieuw geladen.', 'conflict' => true] + drawPayload($db, $tournamentId), 409);
        }
        if ($current) {
            $drawId = (int)$current['id'];
            $db->prepare('UPDATE draws SET bracket_size = ?, version = version + 1, updated_at = NOW() WHERE id = ?')->execute([$capacity, $drawId]);
        } else {
            $db->prepare("INSERT INTO draws (tournament_id, status, bracket_size, version) VALUES (?, 'draft', ?, 1)")->execute([$tournamentId, $capacity]);
            $drawId = (int)$db->lastInsertId();
        }
        $db->prepare('DELETE FROM draw_slots WHERE draw_id = ?')->execute([$drawId]);
        $insertSlot = $db->prepare('INSERT INTO draw_slots (draw_id, position, player_id, is_bye) VALUES (?, ?, ?, ?)');
        foreach ($normalized as $position => $slot) {
            if ($slot['player_id'] === null && !$slot['is_bye']) continue;
            $insertSlot->execute([$drawId, $position, $slot['player_id'], $slot['is_bye'] ? 1 : 0]);
        }
        $db->prepare('UPDATE players SET player_number = NULL WHERE tournament_id = ?')->execute([$tournamentId]);
        $assignNumber = $db->prepare('UPDATE players SET player_number = ? WHERE id = ? AND tournament_id = ?');
        foreach ($normalized as $position => $slot) if ($slot['player_id'] !== null) $assignNumber->execute([$position, $slot['player_id'], $tournamentId]);
        Audit::record($db, 'draw.saved', 'draw', $drawId, $user['id'], $tournamentId, ['assigned_players' => count($playerIds)]);
        $db->commit();
        Http::json(drawPayload($db, $tournamentId));
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/draw/publish$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $db->beginTransaction();
        $drawStatement = $db->prepare(
            'SELECT d.id, d.status, d.bracket_size, t.capacity, t.default_match_minutes, t.final_round_match_minutes, t.final_round_starts_at
             FROM draws d JOIN tournaments t ON t.id = d.tournament_id WHERE d.tournament_id = ? LIMIT 1 FOR UPDATE'
        );
        $drawStatement->execute([$tournamentId]);
        $draw = $drawStatement->fetch();
        if (!$draw) Http::json(['error' => 'Sla eerst een conceptloting op.'], 409);
        // Publishing never replaces existing matches: that is what the explicit reset is for.
        if ($draw['status'] === 'published') Http::json(['error' => 'De loting is al gepubliceerd. Gebruik "Loting resetten" om opnieuw te beginnen.'], 409);
        $capacity = (int)$draw['capacity'];
        if ((int)$draw['bracket_size'] !== $capacity) Http::json(['error' => 'De grootte van de loting komt niet overeen met de huidige deelnemerslimiet.'], 409);
        $slotsStatement = $db->prepare(
            'SELECT ds.position, ds.player_id, ds.is_bye, p.registration_status FROM draw_slots ds LEFT JOIN players p ON p.id = ds.player_id WHERE ds.draw_id = ? ORDER BY ds.position'
        );
        $slotsStatement->execute([(int)$draw['id']]);
        $rows = $slotsStatement->fetchAll();
        if (count($rows) !== $capacity) Http::json(['error' => 'Vul iedere positie met een speler of bye voordat je publiceert.'], 422);
        $slots = [];
        foreach ($rows as $slot) {
            $position = (int)$slot['position'];
            $playerId = $slot['player_id'] !== null ? (int)$slot['player_id'] : null;
            $isBye = (bool)$slot['is_bye'];
            if (($playerId === null) === !$isBye) Http::json(['error' => "Positie {$position} is ongeldig."], 422);
            if ($playerId !== null && $slot['registration_status'] !== 'confirmed') Http::json(['error' => "De speler op positie {$position} is niet meer betaald."], 422);
            $slots[$position] = ['player_id' => $playerId, 'is_bye' => $isBye];
        }
        for ($position = 1; $position <= $capacity; $position += 2) {
            if ($slots[$position]['is_bye'] && $slots[$position + 1]['is_bye']) Http::json(['error' => "Wedstrijd " . ((int)(($position + 1) / 2)) . ' bevat twee byes. Plaats minimaal één speler.'], 422);
        }
        $existingMatches = $db->prepare('SELECT COUNT(*) FROM matches WHERE tournament_id = ?');
        $existingMatches->execute([$tournamentId]);
        if ((int)$existingMatches->fetchColumn() > 0) Http::json(['error' => 'Er bestaan nog wedstrijden van een eerdere publicatie. Reset de loting eerst.'], 409);
        $insertMatch = $db->prepare(
            "INSERT INTO matches (tournament_id, round_number, bracket_position, player_one_id, player_two_id,
                player_one_is_bye, player_two_is_bye, duration_minutes, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft')"
        );
        $roundCount = (int)round(log($capacity, 2));
        if (2 ** $roundCount !== $capacity) {
            $db->rollBack();
            Http::json(['error' => 'De deelnemerslimiet moet een macht van twee zijn.'], 422);
        }
        $matchIds = [];
        for ($round = 1; $round <= $roundCount; $round++) {
            $matchesInRound = (int)($capacity / (2 ** $round));
            $duration = $round >= (int)$draw['final_round_starts_at'] ? (int)$draw['final_round_match_minutes'] : (int)$draw['default_match_minutes'];
            for ($bracketPosition = 1; $bracketPosition <= $matchesInRound; $bracketPosition++) {
                $insertMatch->execute([$tournamentId, $round, $bracketPosition, null, null, 0, 0, $duration]);
                $matchIds[$round][$bracketPosition] = (int)$db->lastInsertId();
            }
        }
        $linkMatch = $db->prepare('UPDATE matches SET next_match_id = ?, next_match_slot = ? WHERE id = ?');
        for ($round = 1; $round < $roundCount; $round++) {
            foreach ($matchIds[$round] as $bracketPosition => $matchId) {
                $nextPosition = (int)ceil($bracketPosition / 2);
                $linkMatch->execute([$matchIds[$round + 1][$nextPosition], $bracketPosition % 2 === 1 ? 'player_one' : 'player_two', $matchId]);
            }
        }
        $setOpeningMatch = $db->prepare(
            'UPDATE matches SET player_one_id = ?, player_two_id = ?, player_one_is_bye = ?, player_two_is_bye = ?,
                winner_id = ?, result_type = ?, status = ?, completed_at = ?, updated_by = ? WHERE id = ?'
        );
        $advanceBye = $db->prepare('UPDATE matches SET player_one_id = IF(? = \'player_one\', ?, player_one_id), player_two_id = IF(? = \'player_two\', ?, player_two_id) WHERE id = ?');
        $matchPosition = 1;
        for ($position = 1; $position <= $capacity; $position += 2) {
            $one = $slots[$position];
            $two = $slots[$position + 1];
            $byeWinner = $one['is_bye'] ? $two['player_id'] : ($two['is_bye'] ? $one['player_id'] : null);
            $setOpeningMatch->execute([$one['player_id'], $two['player_id'], $one['is_bye'] ? 1 : 0, $two['is_bye'] ? 1 : 0,
                $byeWinner, $byeWinner ? 'bye' : null, $byeWinner ? 'complete' : 'draft', $byeWinner ? date('Y-m-d H:i:s') : null, $byeWinner ? $user['id'] : null, $matchIds[1][$matchPosition]]);
            if ($byeWinner !== null && $roundCount > 1) {
                $slotName = $matchPosition % 2 === 1 ? 'player_one' : 'player_two';
                $advanceBye->execute([$slotName, $byeWinner, $slotName, $byeWinner, $matchIds[2][(int)ceil($matchPosition / 2)]]);
            }
            $matchPosition++;
        }
        $db->prepare("UPDATE draws SET status = 'published', published_at = NOW(), published_by = ?, version = version + 1 WHERE id = ?")->execute([$user['id'], (int)$draw['id']]);
        Audit::record($db, 'draw.published', 'draw', (int)$draw['id'], $user['id'], $tournamentId, ['matches_created' => $capacity - 1, 'rounds_created' => $roundCount]);
        $db->commit();
        $payload = drawPayload($db, $tournamentId);
        $payload['matches_created'] = $capacity - 1;
        Http::json($payload);
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/draw/reset$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $confirmation = trim((string)(Http::input()['confirm'] ?? ''));
        $db->beginTransaction();
        $statement = $db->prepare('SELECT d.id, d.status, t.name FROM draws d JOIN tournaments t ON t.id = d.tournament_id WHERE d.tournament_id = ? FOR UPDATE');
        $statement->execute([$tournamentId]);
        $draw = $statement->fetch();
        if (!$draw || $draw['status'] !== 'published') {
            $db->rollBack();
            Http::json(['error' => 'Alleen een gepubliceerde loting kan worden gereset.'], 409);
        }
        if ($confirmation !== trim((string)$draw['name'])) {
            $db->rollBack();
            Http::json(['error' => 'Typ de naam van het toernooi exact over om de reset te bevestigen.'], 422);
        }
        $results = $db->prepare("SELECT COUNT(*) FROM matches WHERE tournament_id = ? AND winner_id IS NOT NULL AND (result_type IS NULL OR result_type <> 'bye')");
        $results->execute([$tournamentId]);
        $resultsLost = (int)$results->fetchColumn();
        $deletedMatches = $db->prepare('DELETE FROM matches WHERE tournament_id = ?');
        $deletedMatches->execute([$tournamentId]);
        $deletedBreaks = $db->prepare('DELETE FROM schedule_items WHERE tournament_id = ? AND is_automatic = 1');
        $deletedBreaks->execute([$tournamentId]);
        $db->prepare("UPDATE draws SET status = 'draft', published_at = NULL, published_by = NULL, version = version + 1 WHERE id = ?")->execute([(int)$draw['id']]);
        // Players who withdrew while the draw was published lose their position now, as they
        // would have in a draft; otherwise the next draft save would be refused.
        $withdrawn = $db->prepare("SELECT ds.position, ds.player_id FROM draw_slots ds JOIN players p ON p.id = ds.player_id WHERE ds.draw_id = ? AND p.registration_status <> 'confirmed' ORDER BY ds.position");
        $withdrawn->execute([(int)$draw['id']]);
        $freed = $withdrawn->fetchAll();
        foreach ($freed as $slot) {
            $db->prepare('DELETE FROM draw_slots WHERE draw_id = ? AND player_id = ?')->execute([(int)$draw['id'], (int)$slot['player_id']]);
            $db->prepare('UPDATE players SET player_number = NULL WHERE id = ?')->execute([(int)$slot['player_id']]);
        }
        $freedPositions = array_map(static fn(array $slot): int => (int)$slot['position'], $freed);
        Audit::record($db, 'draw.reset', 'draw', (int)$draw['id'], $user['id'], $tournamentId, [
            'matches_deleted' => $deletedMatches->rowCount(),
            'results_lost' => $resultsLost,
            'automatic_breaks_deleted' => $deletedBreaks->rowCount(),
            'freed_positions' => $freedPositions,
        ]);
        $db->commit();
        Http::json(drawPayload($db, $tournamentId) + ['results_lost' => $resultsLost, 'freed_positions' => $freedPositions]);
    }

    if ($method === 'GET' && $path === '/api/admin/matches') {
        Auth::requireRole($db, ['administrator', 'host']);
        $tournamentId = max(1, (int)($_GET['tournament_id'] ?? 1));
        Http::json(matchesPayload($db, $tournamentId));
    }

    if ($method === 'POST' && preg_match('#^/api/admin/matches/(\d+)/winner$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator', 'host']);
        Auth::verifyCsrf($user);
        $data = Http::input();
        $winnerId = (int)($data['winner_id'] ?? 0);
        $resultType = (string)($data['result_type'] ?? 'played');
        if (!in_array($resultType, ['played', 'walkover'], true)) Http::json(['error' => 'Ongeldig type uitslag.'], 422);
        $match = lockMatchForResult($db, (int)$matches[1], $data);
        $matchId = (int)$match['id'];
        $participants = array_values(array_filter([(int)($match['player_one_id'] ?? 0), (int)($match['player_two_id'] ?? 0)]));
        if ($winnerId <= 0 || !in_array($winnerId, $participants, true)) {
            $db->rollBack();
            Http::json(['error' => 'Kies één van de spelers in deze wedstrijd.'], 422);
        }
        if (count($participants) !== 2) {
            $db->rollBack();
            Http::json(['error' => 'Deze wedstrijd kan nog niet handmatig worden afgerond.'], 409);
        }
        $current = $match['winner_id'] !== null ? (int)$match['winner_id'] : null;
        // The same tap twice (double tap, retry, two hosts agreeing) changes nothing.
        if ($current === $winnerId && $match['result_type'] === $resultType) {
            $db->rollBack();
            Http::json(matchesPayload($db, (int)$match['tournament_id']));
        }
        // Only change what the client actually saw; anything else is a stale view.
        if ($current !== $match['expected_winner_id']) rejectStaleResult($db, $match);
        $corrected = $current !== null && $current !== $winnerId;
        $cleared = $corrected ? clearDownstreamResult($db, $match, (int)$user['id']) : [];
        $db->prepare("UPDATE matches SET winner_id = ?, result_type = ?, status = 'complete', completed_at = NOW(), updated_by = ? WHERE id = ?")
            ->execute([$winnerId, $resultType, $user['id'], $matchId]);
        if ($match['next_match_id'] !== null && $match['next_match_slot'] !== null) {
            $slot = $match['next_match_slot'] === 'player_two' ? 'player_two_id' : 'player_one_id';
            $db->prepare("UPDATE matches SET {$slot} = ?, updated_by = ? WHERE id = ?")->execute([$winnerId, $user['id'], (int)$match['next_match_id']]);
        }
        $action = $corrected ? 'match.winner_corrected' : ($current !== null ? 'match.result_type_changed' : 'match.winner_selected');
        Audit::record($db, $action, 'match', $matchId, $user['id'], (int)$match['tournament_id'], [
            'winner_id' => $winnerId,
            'result_type' => $resultType,
            'previous_winner_id' => $current,
            'cleared_match_ids' => array_column($cleared, 'id'),
        ]);
        $db->commit();
        Http::json(matchesPayload($db, (int)$match['tournament_id']));
    }

    if ($method === 'POST' && preg_match('#^/api/admin/matches/(\d+)/clear$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator', 'host']);
        Auth::verifyCsrf($user);
        $match = lockMatchForResult($db, (int)$matches[1], Http::input());
        $current = $match['winner_id'] !== null ? (int)$match['winner_id'] : null;
        if ($current === null && $match['expected_winner_id'] === null) {
            $db->rollBack();
            Http::json(matchesPayload($db, (int)$match['tournament_id']));
        }
        if ($current !== $match['expected_winner_id']) rejectStaleResult($db, $match);
        $cleared = clearDownstreamResult($db, $match, (int)$user['id']);
        $db->prepare("UPDATE matches SET winner_id = NULL, result_type = NULL, completed_at = NULL,
            status = IF(scheduled_at IS NULL, 'draft', 'scheduled'), updated_by = ? WHERE id = ?")->execute([$user['id'], (int)$match['id']]);
        Audit::record($db, 'match.result_cleared', 'match', (int)$match['id'], $user['id'], (int)$match['tournament_id'], [
            'previous_winner_id' => $current,
            'cleared_match_ids' => array_column($cleared, 'id'),
        ]);
        $db->commit();
        Http::json(matchesPayload($db, (int)$match['tournament_id']));
    }

    if ($method === 'GET' && preg_match('#^/api/admin/matches/(\d+)/correction-impact$#', $path, $matches)) {
        Auth::requireRole($db, ['administrator', 'host']);
        $statement = $db->prepare('SELECT * FROM matches WHERE id = ?');
        $statement->execute([(int)$matches[1]]);
        $match = $statement->fetch();
        if (!$match) Http::json(['error' => 'Wedstrijd niet gevonden.'], 404);
        // Nothing downstream changes when the match has no result yet.
        $impact = $match['winner_id'] === null ? [] : downstreamImpact($db, $match, false);
        Http::json(['match_id' => (int)$match['id'], 'winner_id' => $match['winner_id'] !== null ? (int)$match['winner_id'] : null, 'impact' => $impact]);
    }

    if ($method === 'GET' && preg_match('#^/api/admin/tournaments/(\d+)/schedule$#', $path, $matches)) {
        Auth::requireRole($db, ['administrator', 'host']);
        Http::json(schedulePayload($db, (int)$matches[1]));
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/schedule/plan$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $data = Http::input();
        $round = max(1, (int)($data['round_number'] ?? 0));
        $startsAt = scheduleDateTime($data['starts_at'] ?? '');
        $courtIds = array_values(array_unique(array_filter([(int)($data['first_court_id'] ?? 0), (int)($data['second_court_id'] ?? 0)])));
        if (!$courtIds) Http::json(['error' => 'Kies minimaal één baan.'], 422);
        $placeholders = implode(',', array_fill(0, count($courtIds), '?'));
        $courtStatement = $db->prepare("SELECT id FROM courts WHERE tournament_id = ? AND is_active = 1 AND id IN ({$placeholders})");
        $courtStatement->execute(array_merge([$tournamentId], $courtIds));
        if (count($courtStatement->fetchAll()) !== count($courtIds)) Http::json(['error' => 'Een geselecteerde baan bestaat niet of is inactief.'], 422);
        $exists = $db->prepare('SELECT COUNT(*) FROM matches WHERE tournament_id = ? AND round_number = ?');
        $exists->execute([$tournamentId, $round]);
        if ((int)$exists->fetchColumn() === 0) Http::json(['error' => 'Deze ronde bevat nog geen wedstrijden.'], 409);
        // Only matches that still have to be played get a court and time: no byes, nothing finished.
        $matchStatement = $db->prepare(
            "SELECT id, duration_minutes FROM matches
             WHERE tournament_id = ? AND round_number = ? AND status <> 'complete'
               AND player_one_is_bye = 0 AND player_two_is_bye = 0
             ORDER BY bracket_position"
        );
        $matchStatement->execute([$tournamentId, $round]);
        $roundMatches = $matchStatement->fetchAll();
        if (!$roundMatches) Http::json(['error' => 'Deze ronde heeft geen wedstrijden meer die gespeeld moeten worden.'], 409);
        $settingsStatement = $db->prepare('SELECT starts_at, break_every_minutes, break_duration_minutes FROM tournaments WHERE id = ? LIMIT 1');
        $settingsStatement->execute([$tournamentId]);
        $settings = $settingsStatement->fetch();
        if (!$settings) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
        $firstCount = (int)ceil(count($roundMatches) / 2);
        $lanes = [array_slice($roundMatches, 0, $firstCount), array_slice($roundMatches, $firstCount)];
        if ($lanes[1] && count($courtIds) < 2) Http::json(['error' => 'Kies voor beide helften een verschillende baan.'], 422);
        $cursor = new DateTimeImmutable($startsAt);
        $breakEvery = (int)$settings['break_every_minutes'];
        $breakDuration = (int)$settings['break_duration_minutes'];
        $waves = max(count($lanes[0]), count($lanes[1]));
        $db->beginTransaction();
        $db->prepare("DELETE FROM schedule_items WHERE tournament_id = ? AND is_automatic = 1 AND title = ?")
            ->execute([$tournamentId, "Pauze · Ronde {$round}"]);
        // Byes and finished matches keep no planned slot in this round.
        $db->prepare(
            "UPDATE matches SET court_id = NULL, scheduled_at = NULL
             WHERE tournament_id = ? AND round_number = ? AND status = 'complete' AND (player_one_is_bye = 1 OR player_two_is_bye = 1)"
        )->execute([$tournamentId, $round]);
        $elapsed = minutesSinceLastRest($db, $tournamentId, $round, $startsAt, (string)$settings['starts_at'], $breakDuration);
        $scheduleMatch = $db->prepare("UPDATE matches SET court_id = ?, scheduled_at = ?, status = IF(status = 'complete', 'complete', 'scheduled'), updated_by = ? WHERE id = ?");
        $addBreak = $db->prepare("INSERT INTO schedule_items (tournament_id, item_type, title, starts_at, duration_minutes, is_tournament_wide, is_automatic) VALUES (?, 'break', ?, ?, ?, 1, 1)");
        for ($wave = 0; $wave < $waves; $wave++) {
            $waveDuration = 0;
            foreach ($lanes as $laneIndex => $lane) {
                if (!isset($lane[$wave])) continue;
                $courtId = $courtIds[min($laneIndex, count($courtIds) - 1)];
                $scheduleMatch->execute([$courtId, $cursor->format('Y-m-d H:i:s'), $user['id'], (int)$lane[$wave]['id']]);
                $waveDuration = max($waveDuration, (int)$lane[$wave]['duration_minutes']);
            }
            $cursor = $cursor->modify("+{$waveDuration} minutes");
            $elapsed += $waveDuration;
            if ($elapsed >= $breakEvery && $wave < $waves - 1) {
                $addBreak->execute([$tournamentId, "Pauze · Ronde {$round}", $cursor->format('Y-m-d H:i:s'), $breakDuration]);
                $cursor = $cursor->modify("+{$breakDuration} minutes");
                $elapsed = 0;
            }
        }
        Audit::record($db, 'schedule.round_planned', 'tournament', $tournamentId, $user['id'], $tournamentId, ['round_number' => $round, 'matches' => count($roundMatches)]);
        $db->commit();
        Http::json(schedulePayload($db, $tournamentId));
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/matches/(\d+)/schedule$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $matchId = (int)$matches[1];
        $data = Http::input();
        $courtId = (int)($data['court_id'] ?? 0);
        $duration = (int)($data['duration_minutes'] ?? 0);
        if ($courtId <= 0 || $duration < 1 || $duration > 60) Http::json(['error' => 'Kies een baan en een duur tussen 1 en 60 minuten.'], 422);
        $current = $db->prepare('SELECT tournament_id FROM matches WHERE id = ? LIMIT 1');
        $current->execute([$matchId]);
        $tournamentId = (int)$current->fetchColumn();
        if (!$tournamentId) Http::json(['error' => 'Wedstrijd niet gevonden.'], 404);
        $court = $db->prepare('SELECT id FROM courts WHERE id = ? AND tournament_id = ? AND is_active = 1');
        $court->execute([$courtId, $tournamentId]);
        if (!$court->fetch()) Http::json(['error' => 'Baan niet gevonden of inactief.'], 422);
        $db->prepare("UPDATE matches SET court_id = ?, scheduled_at = ?, duration_minutes = ?, status = IF(status = 'complete', 'complete', 'scheduled'), updated_by = ? WHERE id = ?")
            ->execute([$courtId, scheduleDateTime($data['starts_at'] ?? ''), $duration, $user['id'], $matchId]);
        Audit::record($db, 'schedule.match_updated', 'match', $matchId, $user['id'], $tournamentId);
        Http::json(schedulePayload($db, $tournamentId));
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/schedule/items$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $data = Http::input();
        $title = trim((string)($data['title'] ?? ''));
        $type = (string)($data['item_type'] ?? 'custom');
        $duration = (int)($data['duration_minutes'] ?? 0);
        $wide = !empty($data['is_tournament_wide']);
        $courtId = $wide ? null : (int)($data['court_id'] ?? 0);
        if ($title === '' || !in_array($type, ['break', 'ceremony', 'maintenance', 'custom'], true) || $duration < 1 || $duration > 240) Http::json(['error' => 'Vul een titel, type en geldige duur in.'], 422);
        if (!$wide && !$courtId) Http::json(['error' => 'Kies een baan of maak het onderdeel toernooibreed.'], 422);
        if ($courtId) {
            $court = $db->prepare('SELECT id FROM courts WHERE id = ? AND tournament_id = ?');
            $court->execute([$courtId, $tournamentId]);
            if (!$court->fetch()) Http::json(['error' => 'Baan niet gevonden.'], 422);
        }
        $db->prepare('INSERT INTO schedule_items (tournament_id, court_id, item_type, title, starts_at, duration_minutes, is_tournament_wide) VALUES (?, ?, ?, ?, ?, ?, ?)')
            ->execute([$tournamentId, $courtId, $type, $title, scheduleDateTime($data['starts_at'] ?? ''), $duration, $wide ? 1 : 0]);
        $itemId = (int)$db->lastInsertId();
        Audit::record($db, 'schedule.item_created', 'schedule_item', $itemId, $user['id'], $tournamentId, ['title' => $title]);
        Http::json(schedulePayload($db, $tournamentId), 201);
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/schedule/items/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $itemId = (int)$matches[1];
        $data = Http::input();
        $current = $db->prepare('SELECT tournament_id FROM schedule_items WHERE id = ? LIMIT 1');
        $current->execute([$itemId]);
        $tournamentId = (int)$current->fetchColumn();
        if (!$tournamentId) Http::json(['error' => 'Programmaonderdeel niet gevonden.'], 404);
        $title = trim((string)($data['title'] ?? ''));
        $type = (string)($data['item_type'] ?? 'custom');
        $duration = (int)($data['duration_minutes'] ?? 0);
        $wide = !empty($data['is_tournament_wide']);
        $courtId = $wide ? null : (int)($data['court_id'] ?? 0);
        if ($title === '' || !in_array($type, ['break', 'ceremony', 'maintenance', 'custom'], true) || $duration < 1 || $duration > 240) Http::json(['error' => 'Vul geldige gegevens in.'], 422);
        if (!$wide) {
            $court = $db->prepare('SELECT id FROM courts WHERE id = ? AND tournament_id = ?');
            $court->execute([$courtId, $tournamentId]);
            if (!$court->fetch()) Http::json(['error' => 'Baan niet gevonden.'], 422);
        }
        $db->prepare('UPDATE schedule_items SET court_id = ?, item_type = ?, title = ?, starts_at = ?, duration_minutes = ?, is_tournament_wide = ?, is_automatic = 0 WHERE id = ?')
            ->execute([$courtId ?: null, $type, $title, scheduleDateTime($data['starts_at'] ?? ''), $duration, $wide ? 1 : 0, $itemId]);
        Audit::record($db, 'schedule.item_updated', 'schedule_item', $itemId, $user['id'], $tournamentId);
        Http::json(schedulePayload($db, $tournamentId));
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/schedule/items/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $itemId = (int)$matches[1];
        $current = $db->prepare('SELECT tournament_id FROM schedule_items WHERE id = ? LIMIT 1');
        $current->execute([$itemId]);
        $tournamentId = (int)$current->fetchColumn();
        if (!$tournamentId) Http::json(['error' => 'Programmaonderdeel niet gevonden.'], 404);
        $db->prepare('DELETE FROM schedule_items WHERE id = ?')->execute([$itemId]);
        Audit::record($db, 'schedule.item_deleted', 'schedule_item', $itemId, $user['id'], $tournamentId);
        Http::json(schedulePayload($db, $tournamentId));
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/schedule/swap$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $data = Http::input();
        $firstKind = ($data['first']['kind'] ?? '') === 'item' ? 'item' : 'match';
        $secondKind = ($data['second']['kind'] ?? '') === 'item' ? 'item' : 'match';
        $firstId = (int)($data['first']['id'] ?? 0);
        $secondId = (int)($data['second']['id'] ?? 0);
        $table = static fn(string $kind): string => $kind === 'item' ? 'schedule_items' : 'matches';
        $timeColumn = static fn(string $kind): string => $kind === 'item' ? 'starts_at' : 'scheduled_at';
        $fetch = static function (PDO $db, string $tableName, string $timeField, int $id, int $tournament): array {
            $statement = $db->prepare("SELECT id, court_id, {$timeField} AS schedule_time FROM {$tableName} WHERE id = ? AND tournament_id = ? LIMIT 1");
            $statement->execute([$id, $tournament]);
            return $statement->fetch() ?: [];
        };
        $first = $fetch($db, $table($firstKind), $timeColumn($firstKind), $firstId, $tournamentId);
        $second = $fetch($db, $table($secondKind), $timeColumn($secondKind), $secondId, $tournamentId);
        if (!$first || !$second || $first['schedule_time'] === null || $second['schedule_time'] === null) Http::json(['error' => 'Beide onderdelen moeten gepland zijn.'], 422);
        $db->beginTransaction();
        $db->prepare('UPDATE ' . $table($firstKind) . ' SET court_id = ?, ' . $timeColumn($firstKind) . ' = ? WHERE id = ?')->execute([$second['court_id'], $second['schedule_time'], $firstId]);
        $db->prepare('UPDATE ' . $table($secondKind) . ' SET court_id = ?, ' . $timeColumn($secondKind) . ' = ? WHERE id = ?')->execute([$first['court_id'], $first['schedule_time'], $secondId]);
        Audit::record($db, 'schedule.items_swapped', 'tournament', $tournamentId, $user['id'], $tournamentId, ['first' => $data['first'] ?? null, 'second' => $data['second'] ?? null]);
        $db->commit();
        Http::json(schedulePayload($db, $tournamentId));
    }

    if ($method === 'GET' && $path === '/api/admin/overview') {
        Auth::requireRole($db, ['administrator', 'host']);
        $tournamentId = max(1, (int)($_GET['tournament_id'] ?? 1));
        // Matches decided by a bye are not "played"; the total counts only real matches.
        $progress = $db->prepare(
            "SELECT COUNT(*) AS total,
                    SUM(status = 'complete') AS completed,
                    MAX(round_number) AS round_count,
                    MIN(IF(status <> 'complete', round_number, NULL)) AS current_round
             FROM matches WHERE tournament_id = ? AND (result_type IS NULL OR result_type <> 'bye')"
        );
        $progress->execute([$tournamentId]);
        $counts = $progress->fetch();
        $roundCount = $db->prepare('SELECT MAX(round_number) FROM matches WHERE tournament_id = ?');
        $roundCount->execute([$tournamentId]);
        $upcoming = $db->prepare(
            "SELECT m.id, m.round_number, m.bracket_position, m.scheduled_at, c.name AS court_name,
                    p1.name AS player_one_name, p1.player_number AS player_one_number,
                    p2.name AS player_two_name, p2.player_number AS player_two_number
             FROM matches m LEFT JOIN courts c ON c.id = m.court_id
             LEFT JOIN players p1 ON p1.id = m.player_one_id LEFT JOIN players p2 ON p2.id = m.player_two_id
             WHERE m.tournament_id = ? AND m.status <> 'complete' AND m.scheduled_at IS NOT NULL
             ORDER BY m.scheduled_at, m.round_number, m.bracket_position LIMIT 5"
        );
        $upcoming->execute([$tournamentId]);
        // Names only: the overview is also shown to Hosts.
        $latest = $db->prepare(
            "SELECT id, name, player_number, registration_status, created_at FROM players
             WHERE tournament_id = ? AND registration_status IN ('confirmed','payment_pending')
             ORDER BY created_at DESC, id DESC LIMIT 5"
        );
        $latest->execute([$tournamentId]);
        Http::json([
            'matches' => [
                'total' => (int)$counts['total'],
                'completed' => (int)$counts['completed'],
                'round_count' => (int)$roundCount->fetchColumn(),
                'current_round' => $counts['current_round'] !== null ? (int)$counts['current_round'] : null,
            ],
            'upcoming' => $upcoming->fetchAll(),
            'latest_registrations' => $latest->fetchAll(),
        ]);
    }

    if ($method === 'GET' && $path === '/api/admin/players') {
        $user = Auth::requireRole($db, ['administrator', 'host']);
        $tournamentId = max(1, (int)($_GET['tournament_id'] ?? 1));
        if ($user['role'] === 'host') {
            // Hosts check players in on event day: name, number, status and a phone number to
            // reach a missing player. Email, birth date, KNLTB number and ratings stay with Administrators.
            $statement = $db->prepare(
                "SELECT p.id, p.player_number, p.name, p.phone, p.registration_status, p.checked_in_at
                 FROM players p WHERE p.tournament_id = ? ORDER BY COALESCE(p.player_number, 9999), p.name"
            );
            $statement->execute([$tournamentId]);
            Http::json(['players' => $statement->fetchAll()]);
        }
        $statement = $db->prepare(
            "SELECT p.id, p.player_number, p.sponsor_id, s.name AS sponsor_name, p.name, p.email, p.phone,
                    p.knltb_number, p.singles_rating, p.doubles_rating, p.entrance_song_query, p.entrance_song_url,
                    p.registration_status, p.checked_in_at, p.created_at
             FROM players p LEFT JOIN sponsors s ON s.id = p.sponsor_id
             WHERE p.tournament_id = ? ORDER BY COALESCE(p.player_number, 9999), p.name"
        );
        $statement->execute([$tournamentId]);
        Http::json(['players' => $statement->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/admin/players') {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $data = Http::input();
        $tournamentId = max(1, (int)($data['tournament_id'] ?? 1));
        foreach (['name', 'email', 'phone', 'date_of_birth', 'entrance_song_query'] as $field) {
            if (trim((string)($data[$field] ?? '')) === '') Http::json(['error' => "{$field} is verplicht."], 422);
        }
        $email = strtolower(trim((string)$data['email']));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) Http::json(['error' => 'Vul een geldig e-mailadres in.'], 422);
        $noMembership = noMembershipDeclared($data);
        if ($qualificationError = playingQualificationError($data, $noMembership)) Http::json(['error' => $qualificationError], 422);
        $tournament = $db->prepare('SELECT id, name, starts_at, timezone, capacity, privacy_version, terms_version FROM tournaments WHERE id = ? LIMIT 1');
        $tournament->execute([$tournamentId]);
        $edition = $tournament->fetch();
        if (!$edition) Http::json(['error' => 'Toernooi niet gevonden.'], 404);
        $birthDate = DateTimeImmutable::createFromFormat('!Y-m-d', (string)$data['date_of_birth']);
        $startDate = new DateTimeImmutable($edition['starts_at'], new DateTimeZone($edition['timezone']));
        if (!$birthDate || $birthDate->modify('+18 years') > $startDate) Http::json(['error' => 'De speler moet op de toernooidatum minimaal 18 jaar zijn.'], 422);
        $sponsorId = !empty($data['sponsor_id']) ? (int)$data['sponsor_id'] : null;

        // Same seat rule as public registration, counted under a lock on the edition.
        $db->beginTransaction();
        $db->prepare('SELECT id FROM tournaments WHERE id = ? FOR UPDATE')->execute([$tournamentId]);
        $duplicate = $db->prepare("SELECT id FROM players WHERE tournament_id = ? AND email = ? AND registration_status IN ('payment_pending','confirmed') LIMIT 1");
        $duplicate->execute([$tournamentId, $email]);
        if ($duplicate->fetch()) {
            $db->rollBack();
            Http::json(['error' => 'Er bestaat al een actieve deelnemer met dit e-mailadres.'], 409);
        }
        if ($sponsorId !== null) {
            // A sponsor player takes one of the seats the sponsor's package already holds.
            assertSponsorPlayerCapacity($db, $sponsorId, $tournamentId);
        } elseif (availableSeats($db, $tournamentId) < 1) {
            $db->rollBack();
            Http::json(['error' => 'Er is geen publieke plek vrij: alle plekken zijn bezet, gereserveerd voor een betaling of uitnodiging, of voor sponsors.'], 409);
        }

        // Staff added this player: no acceptance is recorded on their behalf. They are told by email.
        $statement = $db->prepare(
            "INSERT INTO players (tournament_id, sponsor_id, name, email, phone, date_of_birth, age_verified_at, knltb_number,
                singles_rating, doubles_rating, no_association_membership, entrance_song_query, registration_status,
                privacy_version, privacy_accepted_at, terms_version, terms_accepted_at, added_by_user_id, added_by_staff_at)
             VALUES (?, ?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?, ?, 'confirmed', ?, NULL, ?, NULL, ?, NOW())"
        );
        $statement->execute([
            $tournamentId,
            $sponsorId,
            trim((string)$data['name']),
            $email,
            trim((string)$data['phone']),
            $birthDate->format('Y-m-d'),
            trim((string)($data['knltb_number'] ?? '')) ?: null,
            trim((string)($data['singles_rating'] ?? '')) ?: null,
            trim((string)($data['doubles_rating'] ?? '')) ?: null,
            $noMembership ? 1 : 0,
            trim((string)$data['entrance_song_query']),
            $edition['privacy_version'],
            $edition['terms_version'],
            (int)$user['id'],
        ]);
        $playerId = (int)$db->lastInsertId();
        Audit::record($db, 'player.created_manually', 'player', $playerId, $user['id'], $tournamentId, ['payment_bypassed' => true, 'sponsor_id' => $sponsorId]);
        $db->commit();
        $mailStatus = sendStaffAddedNotice($db, $playerId, (int)$user['id']);
        Http::json(['player_id' => $playerId, 'registration_status' => 'confirmed', 'sponsor_id' => $sponsorId, 'email_status' => $mailStatus], 201);
    }

    if ($method === 'GET' && preg_match('#^/api/admin/players/(\d+)$#', $path, $matches)) {
        Auth::requireRole($db, ['administrator']);
        $statement = $db->prepare(
            "SELECT p.id, p.player_number, p.sponsor_id, s.name AS sponsor_name, p.name, p.email, p.phone,
                    p.date_of_birth, p.knltb_number, p.singles_rating, p.doubles_rating,
                    p.no_association_membership = 1 AS no_tennis_association_membership, p.entrance_song_query,
                    p.entrance_song_url, p.registration_status, p.checked_in_at, p.created_at,
                    p.privacy_version, p.privacy_accepted_at, p.terms_version, p.terms_accepted_at,
                    p.added_by_staff_at, u.name AS added_by_name
             FROM players p LEFT JOIN sponsors s ON s.id = p.sponsor_id LEFT JOIN users u ON u.id = p.added_by_user_id
             WHERE p.id = ? LIMIT 1"
        );
        $statement->execute([(int)$matches[1]]);
        $player = $statement->fetch();
        if (!$player) Http::json(['error' => 'Deelnemer niet gevonden.'], 404);
        $player['no_tennis_association_membership'] = (bool)$player['no_tennis_association_membership'];
        Http::json(['player' => $player]);
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/players/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $playerId = (int)$matches[1];
        $data = Http::input();
        foreach (['name', 'email', 'phone', 'date_of_birth', 'entrance_song_query'] as $field) {
            if (trim((string)($data[$field] ?? '')) === '') Http::json(['error' => "{$field} is verplicht."], 422);
        }
        $email = strtolower(trim((string)$data['email']));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) Http::json(['error' => 'Vul een geldig e-mailadres in.'], 422);
        $status = (string)($data['registration_status'] ?? 'confirmed');
        if (!in_array($status, ['payment_pending', 'confirmed', 'cancelled', 'refunded', 'expired', 'refund_required'], true)) Http::json(['error' => 'Ongeldige deelnemersstatus.'], 422);
        $current = $db->prepare('SELECT tournament_id, registration_status, sponsor_id, no_association_membership FROM players WHERE id = ? LIMIT 1');
        $current->execute([$playerId]);
        $existing = $current->fetch();
        if (!$existing) Http::json(['error' => 'Deelnemer niet gevonden.'], 404);
        $noMembership = noMembershipDeclared($data, (bool)$existing['no_association_membership']);
        if ($qualificationError = playingQualificationError($data, $noMembership)) Http::json(['error' => $qualificationError], 422);
        $tournamentId = (int)$existing['tournament_id'];
        $edition = $db->prepare('SELECT starts_at, timezone FROM tournaments WHERE id = ? LIMIT 1');
        $edition->execute([$tournamentId]);
        $tournament = $edition->fetch();
        $birthDate = DateTimeImmutable::createFromFormat('!Y-m-d', (string)$data['date_of_birth']);
        $startDate = new DateTimeImmutable($tournament['starts_at'], new DateTimeZone($tournament['timezone']));
        if (!$birthDate || $birthDate->modify('+18 years') > $startDate) Http::json(['error' => 'De speler moet op de toernooidatum minimaal 18 jaar zijn.'], 422);
        $sponsorId = !empty($data['sponsor_id']) ? (int)$data['sponsor_id'] : null;
        $previousSponsorId = $existing['sponsor_id'] !== null ? (int)$existing['sponsor_id'] : null;
        $becomesConfirmed = $status === 'confirmed' && $existing['registration_status'] !== 'confirmed';

        $db->beginTransaction();
        if (in_array($status, ['payment_pending', 'confirmed'], true)) {
            $duplicate = $db->prepare("SELECT id FROM players WHERE tournament_id = ? AND email = ? AND id <> ? AND registration_status IN ('payment_pending','confirmed') LIMIT 1");
            $duplicate->execute([$tournamentId, $email, $playerId]);
            if ($duplicate->fetch()) {
                $db->rollBack();
                Http::json(['error' => 'Er bestaat al een actieve deelnemer met dit e-mailadres.'], 409);
            }
        }
        // Capacity only matters when the player takes a seat or a sponsor place they did not have:
        // linking or moving to a sponsor, or becoming confirmed again. Other edits and cancelling
        // never depend on it, so a player of an inactive or full sponsor is never stuck.
        if ($sponsorId !== null && ($sponsorId !== $previousSponsorId || $becomesConfirmed)) {
            assertSponsorPlayerCapacity($db, $sponsorId, $tournamentId, $playerId);
        } elseif ($sponsorId === null && $becomesConfirmed) {
            $db->prepare('SELECT id FROM tournaments WHERE id = ? FOR UPDATE')->execute([$tournamentId]);
            if (availableSeats($db, $tournamentId, $playerId) < 1) {
                $db->rollBack();
                Http::json(['error' => 'Er is geen plek vrij om deze deelnemer weer te bevestigen.'], 409);
            }
        }
        $statement = $db->prepare(
            'UPDATE players SET sponsor_id = ?, name = ?, email = ?, phone = ?, date_of_birth = ?, age_verified_at = NOW(),
                knltb_number = ?, singles_rating = ?, doubles_rating = ?, no_association_membership = ?, entrance_song_query = ?,
                registration_status = ?, payment_reservation_expires_at = IF(? = \'confirmed\', NULL, payment_reservation_expires_at)
             WHERE id = ?'
        );
        $statement->execute([
            $sponsorId, trim((string)$data['name']), $email, trim((string)$data['phone']), $birthDate->format('Y-m-d'),
            trim((string)($data['knltb_number'] ?? '')) ?: null,
            trim((string)($data['singles_rating'] ?? '')) ?: null,
            trim((string)($data['doubles_rating'] ?? '')) ?: null,
            $noMembership ? 1 : 0,
            trim((string)$data['entrance_song_query']), $status, $status, $playerId,
        ]);
        Audit::record($db, 'player.updated', 'player', $playerId, $user['id'], $tournamentId, ['sponsor_id' => $sponsorId, 'registration_status' => $status]);
        $db->commit();
        $response = ['player_id' => $playerId, 'updated' => true];
        // Only confirmed players can be placed, so any move away from confirmed affects the draw.
        $withdrawn = $existing['registration_status'] === 'confirmed' && $status !== 'confirmed';
        if ($withdrawn) $response += withdrawFromDraw($db, $playerId, $tournamentId, (int)$user['id']);
        Http::json($response);
    }

    if ($method === 'GET' && $path === '/api/admin/sponsors') {
        Auth::requireRole($db, ['administrator']);
        $tournamentId = max(1, (int)($_GET['tournament_id'] ?? 1));
        $statement = $db->prepare(
            "SELECT s.id, s.name, s.contact_email, s.contact_phone, s.website_url, s.logo_path, s.player_limit_override,
                    s.is_active, s.show_on_public_pages, st.id AS tier_id, st.name AS tier_name,
                    st.cost_cents AS package_cost_cents, st.included_players AS package_included_players,
                    s.invoice_amount_cents, COALESCE(s.invoice_amount_cents, st.cost_cents) AS invoice_cents,
                    COALESCE(s.player_limit_override, st.included_players) AS effective_player_limit,
                    COUNT(p.id) AS player_count
             FROM sponsors s LEFT JOIN sponsor_tiers st ON st.id = s.tier_id
             LEFT JOIN players p ON p.sponsor_id = s.id AND p.registration_status = 'confirmed'
             WHERE s.tournament_id = ? GROUP BY s.id, st.id ORDER BY st.sort_order, s.sort_order, s.name"
        );
        $statement->execute([$tournamentId]);
        $sponsors = $statement->fetchAll();
        foreach ($sponsors as &$sponsor) $sponsor['logo_url'] = publicAssetUrl($sponsor['logo_path']);
        unset($sponsor);
        $tiers = $db->prepare('SELECT st.id, st.name, st.cost_cents, st.included_players, COUNT(s.id) AS sponsor_count FROM sponsor_tiers st LEFT JOIN sponsors s ON s.tier_id = st.id WHERE st.tournament_id = ? GROUP BY st.id ORDER BY st.sort_order, st.name');
        $tiers->execute([$tournamentId]);
        Http::json(['sponsors' => $sponsors, 'tiers' => $tiers->fetchAll()]);
    }

    if ($method === 'POST' && $path === '/api/admin/sponsor-tiers') {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $data = Http::input();
        $tournamentId = max(1, (int)($data['tournament_id'] ?? 1));
        $name = trim((string)($data['name'] ?? ''));
        $cost = (int)($data['cost_cents'] ?? -1);
        $players = (int)($data['included_players'] ?? -1);
        if ($name === '' || $cost < 0 || $players < 0 || $players > 256) Http::json(['error' => 'Vul een naam, geldige kosten en een spelersaantal in.'], 422);
        $duplicate = $db->prepare('SELECT id FROM sponsor_tiers WHERE tournament_id = ? AND name = ?');
        $duplicate->execute([$tournamentId, $name]);
        if ($duplicate->fetch()) Http::json(['error' => 'Er bestaat al een sponsorpakket met deze naam.'], 409);
        $order = $db->prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 FROM sponsor_tiers WHERE tournament_id = ?');
        $order->execute([$tournamentId]);
        $db->prepare('INSERT INTO sponsor_tiers (tournament_id, name, cost_cents, included_players, sort_order) VALUES (?, ?, ?, ?, ?)')
            ->execute([$tournamentId, $name, $cost, $players, (int)$order->fetchColumn()]);
        $tierId = (int)$db->lastInsertId();
        Audit::record($db, 'sponsor_package.created', 'sponsor_tier', $tierId, $user['id'], $tournamentId, ['cost_cents' => $cost, 'included_players' => $players]);
        Http::json(['tier_id' => $tierId], 201);
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/sponsor-tiers/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tierId = (int)$matches[1];
        $data = Http::input();
        $name = trim((string)($data['name'] ?? ''));
        $cost = (int)($data['cost_cents'] ?? -1);
        $players = (int)($data['included_players'] ?? -1);
        if ($name === '' || $cost < 0 || $players < 0 || $players > 256) Http::json(['error' => 'Vul geldige pakketgegevens in.'], 422);
        $current = $db->prepare('SELECT tournament_id FROM sponsor_tiers WHERE id = ?');
        $current->execute([$tierId]);
        $tournamentId = (int)$current->fetchColumn();
        if (!$tournamentId) Http::json(['error' => 'Sponsorpakket niet gevonden.'], 404);
        $duplicate = $db->prepare('SELECT id FROM sponsor_tiers WHERE tournament_id = ? AND name = ? AND id <> ?');
        $duplicate->execute([$tournamentId, $name, $tierId]);
        if ($duplicate->fetch()) Http::json(['error' => 'Er bestaat al een sponsorpakket met deze naam.'], 409);
        // Sponsors on this package without their own override must still fit their confirmed players.
        $over = sponsorsOverAllowance($db, 's.tier_id = ? AND s.player_limit_override IS NULL', [$tierId], (string)$players);
        if ($over !== []) {
            Http::json(['error' => 'Dit pakket heeft dan te weinig plekken voor: ' . implode(', ', array_map(static fn(array $row): string => "{$row['name']} ({$row['assigned']} spelers)", $over)) . '. Zet die spelers eerst om of geef de sponsor een override.', 'sponsors' => array_column($over, 'name')], 409);
        }
        $db->prepare('UPDATE sponsor_tiers SET name = ?, cost_cents = ?, included_players = ? WHERE id = ?')->execute([$name, $cost, $players, $tierId]);
        Audit::record($db, 'sponsor_package.updated', 'sponsor_tier', $tierId, $user['id'], $tournamentId, ['cost_cents' => $cost, 'included_players' => $players]);
        Http::json(['tier_id' => $tierId, 'updated' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/sponsor-tiers/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tierId = (int)$matches[1];
        $current = $db->prepare('SELECT tournament_id FROM sponsor_tiers WHERE id = ?');
        $current->execute([$tierId]);
        $tournamentId = (int)$current->fetchColumn();
        if (!$tournamentId) Http::json(['error' => 'Sponsorpakket niet gevonden.'], 404);
        $usage = $db->prepare('SELECT COUNT(*) FROM sponsors WHERE tier_id = ?');
        $usage->execute([$tierId]);
        if ((int)$usage->fetchColumn() > 0) Http::json(['error' => 'Verplaats de gekoppelde sponsors voordat je dit pakket verwijdert.'], 409);
        $db->prepare('DELETE FROM sponsor_tiers WHERE id = ?')->execute([$tierId]);
        Audit::record($db, 'sponsor_package.deleted', 'sponsor_tier', $tierId, $user['id'], $tournamentId);
        Http::json(['deleted' => true]);
    }

    if ($method === 'POST' && $path === '/api/admin/sponsors') {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $data = Http::input();
        $tournamentId = max(1, (int)($data['tournament_id'] ?? 1));
        $name = trim((string)($data['name'] ?? ''));
        $tierId = (int)($data['tier_id'] ?? 0);
        if ($name === '' || $tierId < 1) Http::json(['error' => 'Naam en sponsorniveau zijn verplicht.'], 422);
        $tier = $db->prepare('SELECT id FROM sponsor_tiers WHERE id = ? AND tournament_id = ? LIMIT 1');
        $tier->execute([$tierId, $tournamentId]);
        if (!$tier->fetch()) Http::json(['error' => 'Ongeldig sponsorniveau.'], 422);
        $email = strtolower(trim((string)($data['contact_email'] ?? '')));
        if ($email && !filter_var($email, FILTER_VALIDATE_EMAIL)) Http::json(['error' => 'Vul een geldig contact-e-mailadres in.'], 422);
        $override = ($data['player_limit_override'] ?? '') !== '' && $data['player_limit_override'] !== null ? (int)$data['player_limit_override'] : null;
        if ($override !== null && ($override < 0 || $override > 256)) Http::json(['error' => 'De spelersoverride moet tussen 0 en 256 liggen.'], 422);
        $website = sponsorWebsite($data['website_url'] ?? null);
        $invoice = sponsorInvoiceCents($data['invoice_amount_cents'] ?? null);
        $db->prepare('INSERT INTO sponsors (tournament_id, tier_id, name, contact_email, contact_phone, website_url, player_limit_override, invoice_amount_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$tournamentId, $tierId, $name, $email ?: null, trim((string)($data['contact_phone'] ?? '')) ?: null, $website, $override, $invoice]);
        $sponsorId = (int)$db->lastInsertId();
        Audit::record($db, 'sponsor.created', 'sponsor', $sponsorId, $user['id'], $tournamentId);
        Http::json(['sponsor_id' => $sponsorId], 201);
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/sponsors/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $sponsorId = (int)$matches[1];
        $data = Http::input();
        $name = trim((string)($data['name'] ?? ''));
        $tierId = (int)($data['tier_id'] ?? 0);
        if ($name === '' || $tierId < 1) Http::json(['error' => 'Naam en sponsorniveau zijn verplicht.'], 422);
        $current = $db->prepare('SELECT tournament_id FROM sponsors WHERE id = ? LIMIT 1');
        $current->execute([$sponsorId]);
        $sponsor = $current->fetch();
        if (!$sponsor) Http::json(['error' => 'Sponsor niet gevonden.'], 404);
        $tournamentId = (int)$sponsor['tournament_id'];
        $tier = $db->prepare('SELECT id, included_players FROM sponsor_tiers WHERE id = ? AND tournament_id = ? LIMIT 1');
        $tier->execute([$tierId, $tournamentId]);
        $tierRow = $tier->fetch();
        if (!$tierRow) Http::json(['error' => 'Ongeldig sponsorniveau.'], 422);
        $isActive = !array_key_exists('is_active', $data) || (bool)$data['is_active'];
        $showPublic = !array_key_exists('show_on_public_pages', $data) || (bool)$data['show_on_public_pages'];
        $email = strtolower(trim((string)($data['contact_email'] ?? '')));
        if ($email && !filter_var($email, FILTER_VALIDATE_EMAIL)) Http::json(['error' => 'Vul een geldig contact-e-mailadres in.'], 422);
        $override = ($data['player_limit_override'] ?? '') !== '' && $data['player_limit_override'] !== null ? (int)$data['player_limit_override'] : null;
        if ($override !== null && ($override < 0 || $override > 256)) Http::json(['error' => 'De spelersoverride moet tussen 0 en 256 liggen.'], 422);
        $website = sponsorWebsite($data['website_url'] ?? null);
        $invoice = sponsorInvoiceCents($data['invoice_amount_cents'] ?? null);
        // The new allowance (override, or the package's) must still fit the confirmed players.
        $newLimit = $override ?? (int)$tierRow['included_players'];
        $assigned = $db->prepare("SELECT COUNT(*) FROM players WHERE sponsor_id = ? AND registration_status = 'confirmed'");
        $assigned->execute([$sponsorId]);
        $assignedCount = (int)$assigned->fetchColumn();
        if ($assignedCount > $newLimit) {
            Http::json(['error' => "{$name} heeft {$assignedCount} bevestigde spelers; het aantal plekken kan niet lager dan dat. Zet eerst spelers om.", 'sponsors' => [$name]], 409);
        }
        $db->prepare('UPDATE sponsors SET tier_id = ?, name = ?, contact_email = ?, contact_phone = ?, website_url = ?, player_limit_override = ?, invoice_amount_cents = ?, is_active = ?, show_on_public_pages = ? WHERE id = ?')
            ->execute([$tierId, $name, $email ?: null, trim((string)($data['contact_phone'] ?? '')) ?: null, $website, $override, $invoice, $isActive ? 1 : 0, $showPublic ? 1 : 0, $sponsorId]);
        Audit::record($db, 'sponsor.updated', 'sponsor', $sponsorId, $user['id'], $tournamentId, ['tier_id' => $tierId, 'is_active' => $isActive, 'show_on_public_pages' => $showPublic]);
        Http::json(['sponsor_id' => $sponsorId, 'updated' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/sponsors/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $sponsorId = (int)$matches[1];
        $db->beginTransaction();
        $current = $db->prepare('SELECT tournament_id, name, logo_path FROM sponsors WHERE id = ? LIMIT 1 FOR UPDATE');
        $current->execute([$sponsorId]);
        $sponsor = $current->fetch();
        if (!$sponsor) {
            $db->rollBack();
            Http::json(['error' => 'Sponsor niet gevonden.'], 404);
        }
        // A sponsor with players stays for the record: deactivate it instead.
        $linked = $db->prepare('SELECT COUNT(*) FROM players WHERE sponsor_id = ?');
        $linked->execute([$sponsorId]);
        $linkedCount = (int)$linked->fetchColumn();
        if ($linkedCount > 0) {
            $db->rollBack();
            Http::json(['error' => "Deze sponsor heeft {$linkedCount} gekoppelde speler" . ($linkedCount === 1 ? '' : 's') . ' en kan alleen worden gedeactiveerd.'], 409);
        }
        $slides = $db->prepare("DELETE FROM presentation_slides WHERE sponsor_id = ?");
        $slides->execute([$sponsorId]);
        $db->prepare('DELETE FROM sponsors WHERE id = ?')->execute([$sponsorId]);
        Audit::record($db, 'sponsor.deleted', 'sponsor', $sponsorId, $user['id'], (int)$sponsor['tournament_id'], ['slides_removed' => $slides->rowCount()]);
        $db->commit();
        if ($sponsor['logo_path']) {
            $file = __DIR__ . '/' . ltrim((string)$sponsor['logo_path'], '/');
            if (is_file($file)) unlink($file);
        }
        Http::json(['deleted' => true, 'slides_removed' => $slides->rowCount()]);
    }

    if ($method === 'POST' && preg_match('#^/api/admin/sponsors/(\d+)/logo$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $sponsorId = (int)$matches[1];
        $current = $db->prepare('SELECT tournament_id, logo_path FROM sponsors WHERE id = ? LIMIT 1');
        $current->execute([$sponsorId]);
        $sponsor = $current->fetch();
        if (!$sponsor) Http::json(['error' => 'Sponsor niet gevonden.'], 404);
        $file = uploadedFile('logo', 2 * 1024 * 1024, 'Het sponsorlogo is te groot: het maximum is 2 MB.', 'Kies een geldig SVG-logo.');
        $content = file_get_contents($file['tmp_name']);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
        if ($content === false || !in_array($mime, ['image/svg+xml', 'text/plain', 'application/xml', 'text/xml'], true) || !preg_match('/<svg\b[^>]*>/i', $content) || !preg_match('/<\/svg\s*>/i', $content)) {
            Http::json(['error' => 'Het bestand is geen geldige SVG.'], 422);
        }
        try {
            $content = SvgSanitizer::sanitize($content);
        } catch (InvalidArgumentException $invalid) {
            Http::json(['error' => $invalid->getMessage()], 422);
        }
        $directory = __DIR__ . '/uploads/sponsors';
        if (!is_dir($directory) && !mkdir($directory, 0775, true) && !is_dir($directory)) Http::json(['error' => 'De uploadmap kon niet worden aangemaakt.'], 500);
        $filename = bin2hex(random_bytes(16)) . '.svg';
        $target = $directory . '/' . $filename;
        if (file_put_contents($target, $content, LOCK_EX) === false) Http::json(['error' => 'Het sponsorlogo kon niet worden opgeslagen.'], 500);
        $path = '/uploads/sponsors/' . $filename;
        try {
            $db->prepare('UPDATE sponsors SET logo_path = ? WHERE id = ?')->execute([$path, $sponsorId]);
        } catch (Throwable $cause) {
            unlink($target);
            throw $cause;
        }
        if ($sponsor['logo_path']) {
            $oldFile = __DIR__ . '/' . ltrim((string)$sponsor['logo_path'], '/');
            if (is_file($oldFile)) unlink($oldFile);
        }
        Audit::record($db, 'sponsor.logo_uploaded', 'sponsor', $sponsorId, $user['id'], (int)$sponsor['tournament_id']);
        Http::json(['sponsor_id' => $sponsorId, 'logo_path' => $path]);
    }

    if ($method === 'GET' && $path === '/api/admin/players/export') {
        $user = Auth::requireRole($db, ['administrator']);
        $tournamentId = max(1, (int)($_GET['tournament_id'] ?? 1));
        $format = strtolower(trim((string)($_GET['format'] ?? 'csv')));
        if (!in_array($format, ['csv', 'xlsx'], true)) Http::json(['error' => 'Kies CSV of Excel als exportformaat.'], 422);
        $statement = $db->prepare(
            "SELECT p.player_number, p.name, p.email, p.phone, p.knltb_number, p.singles_rating, p.doubles_rating,
                    p.entrance_song_query, p.entrance_song_url, s.name AS sponsor, p.registration_status,
                    IF(p.age_verified_at IS NULL, 'Nee', 'Ja') AS age_verified, p.checked_in_at, p.created_at
             FROM players p LEFT JOIN sponsors s ON s.id = p.sponsor_id
             WHERE p.tournament_id = ? ORDER BY COALESCE(p.player_number, 9999), p.name"
        );
        $statement->execute([$tournamentId]);
        $headers = ['Spelersnummer', 'Naam', 'E-mail', 'Telefoon', 'KNLTB', 'Enkel', 'Dubbel', 'Opkomstnummer', 'Spotify', 'Sponsor', 'Status', '18+ geverifieerd', 'Ingecheckt op', 'Ingeschreven op'];
        $rows = array_map(static fn(array $row): array => array_values($row), $statement->fetchAll());
        Audit::record($db, 'players.exported', 'tournament', $tournamentId, $user['id'], $tournamentId, [
            'format' => $format,
            'filters' => ['tournament_id' => $tournamentId],
            'rows' => count($rows),
        ]);

        if ($format === 'xlsx') {
            $temporaryPath = tempnam(sys_get_temp_dir(), 'matchpoint-xlsx-');
            if ($temporaryPath === false) Http::json(['error' => 'De Excel-export kon niet worden voorbereid.'], 500);
            try {
                Xlsx::create(
                    $temporaryPath,
                    'Deelnemers',
                    $headers,
                    $rows,
                    [0 => 'number', 12 => 'datetime', 13 => 'datetime'],
                    [14, 24, 30, 18, 16, 10, 10, 32, 38, 24, 18, 17, 21, 21]
                );
                header_remove('Content-Type');
                header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                header('Content-Disposition: attachment; filename="matchpoint-deelnemers.xlsx"');
                header('Content-Length: ' . filesize($temporaryPath));
                readfile($temporaryPath);
            } finally {
                if (is_file($temporaryPath)) unlink($temporaryPath);
            }
            exit;
        }

        header_remove('Content-Type');
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="matchpoint-deelnemers.csv"');
        echo "\xEF\xBB\xBF";
        $output = fopen('php://output', 'wb');
        fputcsv($output, $headers, ';');
        foreach ($rows as $row) fputcsv($output, array_map([Csv::class, 'safeCell'], $row), ';');
        fclose($output);
        exit;
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/players/(\d+)/check-in$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator', 'host']);
        Auth::verifyCsrf($user);
        $playerId = (int)$matches[1];
        $data = Http::input();
        $checkedIn = !array_key_exists('checked_in', $data) || (bool)$data['checked_in'];
        $player = $db->prepare('SELECT tournament_id, registration_status FROM players WHERE id = ? LIMIT 1');
        $player->execute([$playerId]);
        $found = $player->fetch();
        if (!$found) Http::json(['error' => 'Deelnemer niet gevonden.'], 404);
        // Only confirmed (paid or staff-added) players can be checked in; checking out always works.
        if ($checkedIn && $found['registration_status'] !== 'confirmed') {
            Http::json(['error' => 'Alleen bevestigde deelnemers kunnen worden ingecheckt.'], 409);
        }
        $db->prepare('UPDATE players SET checked_in_at = IF(?, COALESCE(checked_in_at, NOW()), NULL) WHERE id = ?')->execute([$checkedIn ? 1 : 0, $playerId]);
        Audit::record($db, $checkedIn ? 'player.checked_in' : 'player.check_in_reverted', 'player', $playerId, $user['id'], (int)$found['tournament_id']);
        Http::json(['player_id' => $playerId, 'checked_in' => $checkedIn]);
    }

    if ($method === 'GET' && preg_match('#^/api/admin/tournaments/(\d+)/slides$#', $path, $matches)) {
        Auth::requireRole($db, ['administrator']);
        Http::json(['slides' => presentationSlidesPayload($db, (int)$matches[1])]);
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/slides$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $data = Http::input();
        $type = (string)($data['type'] ?? 'custom');
        $allowed = ['custom', 'sponsor', 'upcoming_matches', 'round_announcement', 'featured_round'];
        if (!in_array($type, $allowed, true)) Http::json(['error' => 'Ongeldig slidetype.'], 422);
        $title = trim((string)($data['title'] ?? '')) ?: null;
        $duration = slideDuration($data['duration_seconds'] ?? null, defaultSlideSeconds($db, $tournamentId));
        $sponsorId = $type === 'sponsor' ? (int)($data['sponsor_id'] ?? 0) : null;
        if ($type === 'custom' && !$title) Http::json(['error' => 'Vul een titel in.'], 422);
        if ($type === 'sponsor') assertSlideSponsor($db, $sponsorId, $tournamentId);
        $order = $db->prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 FROM presentation_slides WHERE tournament_id = ?');
        $order->execute([$tournamentId]);
        $content = [
            'subtitle' => trim((string)($data['subtitle'] ?? '')) ?: null,
            'body' => trim((string)($data['body'] ?? '')) ?: null,
            'round_number' => !empty($data['round_number']) ? (int)$data['round_number'] : null,
        ];
        $db->prepare('INSERT INTO presentation_slides (tournament_id, type, title, content_json, sponsor_id, duration_seconds, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$tournamentId, $type, $title, json_encode($content, JSON_UNESCAPED_UNICODE), $sponsorId ?: null, $duration, (int)$order->fetchColumn(), !array_key_exists('is_active', $data) || $data['is_active'] ? 1 : 0]);
        $slideId = (int)$db->lastInsertId();
        Audit::record($db, 'presentation.slide_created', 'presentation_slide', $slideId, $user['id'], $tournamentId, ['type' => $type]);
        Http::json(['slides' => presentationSlidesPayload($db, $tournamentId)], 201);
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/slides/upload$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $file = uploadedFile('image', 10 * 1024 * 1024, 'De afbeelding is te groot: het maximum is 10 MB.', 'Kies een geldige afbeelding.');
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
        $extensions = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];
        if (!isset($extensions[$mime]) || !getimagesize($file['tmp_name'])) Http::json(['error' => 'Alleen JPG, PNG en WebP zijn toegestaan.'], 422);
        $directory = __DIR__ . '/uploads/presentation';
        if (!is_dir($directory) && !mkdir($directory, 0775, true) && !is_dir($directory)) Http::json(['error' => 'De uploadmap kon niet worden aangemaakt.'], 500);
        $filename = bin2hex(random_bytes(16)) . '.' . $extensions[$mime];
        if (!move_uploaded_file($file['tmp_name'], $directory . '/' . $filename)) Http::json(['error' => 'De afbeelding kon niet worden opgeslagen.'], 500);
        $order = $db->prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 FROM presentation_slides WHERE tournament_id = ?');
        $order->execute([$tournamentId]);
        $title = trim((string)($_POST['title'] ?? '')) ?: pathinfo((string)$file['name'], PATHINFO_FILENAME);
        $duration = slideDuration($_POST['duration_seconds'] ?? null, defaultSlideSeconds($db, $tournamentId));
        $path = '/uploads/presentation/' . $filename;
        try {
            $db->prepare("INSERT INTO presentation_slides (tournament_id, type, title, image_path, duration_seconds, sort_order, is_active) VALUES (?, 'image', ?, ?, ?, ?, 1)")
                ->execute([$tournamentId, $title, $path, $duration, (int)$order->fetchColumn()]);
        } catch (Throwable $cause) {
            if (is_file($directory . '/' . $filename)) unlink($directory . '/' . $filename);
            throw $cause;
        }
        $slideId = (int)$db->lastInsertId();
        Audit::record($db, 'presentation.image_uploaded', 'presentation_slide', $slideId, $user['id'], $tournamentId, ['mime' => $mime]);
        Http::json(['slides' => presentationSlidesPayload($db, $tournamentId)], 201);
    }

    if ($method === 'PATCH' && preg_match('#^/api/admin/slides/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $slideId = (int)$matches[1];
        $data = Http::input();
        $current = $db->prepare('SELECT tournament_id, type, title, content_json, sponsor_id, duration_seconds, is_active FROM presentation_slides WHERE id = ? LIMIT 1');
        $current->execute([$slideId]);
        $slide = $current->fetch();
        if (!$slide) Http::json(['error' => 'Slide niet gevonden.'], 404);
        $tournamentId = (int)$slide['tournament_id'];
        // Only supplied fields change; everything that is left out keeps its value.
        $title = array_key_exists('title', $data) ? (trim((string)$data['title']) ?: null) : $slide['title'];
        if ($slide['type'] === 'custom' && !$title) Http::json(['error' => 'Vul een titel in.'], 422);
        $duration = array_key_exists('duration_seconds', $data) ? slideDuration($data['duration_seconds'], (int)$slide['duration_seconds']) : (int)$slide['duration_seconds'];
        $sponsorId = $slide['sponsor_id'] !== null ? (int)$slide['sponsor_id'] : null;
        if ($slide['type'] === 'sponsor' && array_key_exists('sponsor_id', $data)) {
            $sponsorId = (int)$data['sponsor_id'];
            assertSlideSponsor($db, $sponsorId, $tournamentId);
        }
        $content = $slide['content_json'] ? (json_decode((string)$slide['content_json'], true) ?: []) : [];
        foreach (['subtitle', 'body'] as $field) {
            if (array_key_exists($field, $data)) $content[$field] = trim((string)$data[$field]) ?: null;
        }
        if (array_key_exists('round_number', $data)) $content['round_number'] = !empty($data['round_number']) ? (int)$data['round_number'] : null;
        $isActive = array_key_exists('is_active', $data) ? (bool)$data['is_active'] : (bool)$slide['is_active'];
        $db->prepare('UPDATE presentation_slides SET title = ?, content_json = ?, sponsor_id = ?, duration_seconds = ?, is_active = ? WHERE id = ?')
            ->execute([$title, json_encode($content, JSON_UNESCAPED_UNICODE), $sponsorId ?: null, $duration, $isActive ? 1 : 0, $slideId]);
        Audit::record($db, 'presentation.slide_updated', 'presentation_slide', $slideId, $user['id'], (int)$slide['tournament_id']);
        Http::json(['slides' => presentationSlidesPayload($db, (int)$slide['tournament_id'])]);
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/slides/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $slideId = (int)$matches[1];
        $current = $db->prepare('SELECT tournament_id, image_path FROM presentation_slides WHERE id = ? LIMIT 1');
        $current->execute([$slideId]);
        $slide = $current->fetch();
        if (!$slide) Http::json(['error' => 'Slide niet gevonden.'], 404);
        $db->prepare('DELETE FROM presentation_slides WHERE id = ?')->execute([$slideId]);
        if ($slide['image_path']) {
            $file = __DIR__ . '/' . ltrim((string)$slide['image_path'], '/');
            if (is_file($file)) unlink($file);
        }
        Audit::record($db, 'presentation.slide_deleted', 'presentation_slide', $slideId, $user['id'], (int)$slide['tournament_id']);
        Http::json(['slides' => presentationSlidesPayload($db, (int)$slide['tournament_id'])]);
    }

    if ($method === 'POST' && preg_match('#^/api/admin/tournaments/(\d+)/slides/reorder$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $tournamentId = (int)$matches[1];
        $ids = array_map('intval', Http::input()['slide_ids'] ?? []);
        $existing = $db->prepare('SELECT id FROM presentation_slides WHERE tournament_id = ? ORDER BY sort_order, id');
        $existing->execute([$tournamentId]);
        $existingIds = array_map('intval', array_column($existing->fetchAll(), 'id'));
        if (count($ids) !== count($existingIds) || array_diff($ids, $existingIds) || count($ids) !== count(array_unique($ids))) Http::json(['error' => 'De slidevolgorde is ongeldig.'], 422);
        $db->beginTransaction();
        $update = $db->prepare('UPDATE presentation_slides SET sort_order = ? WHERE id = ? AND tournament_id = ?');
        foreach ($ids as $index => $id) $update->execute([$index + 1, $id, $tournamentId]);
        Audit::record($db, 'presentation.slides_reordered', 'tournament', $tournamentId, $user['id'], $tournamentId);
        $db->commit();
        Http::json(['slides' => presentationSlidesPayload($db, $tournamentId)]);
    }

    if ($method === 'GET' && $path === '/api/public/live') {
        $tournament = publicEdition($db);
        if (!$tournament) Http::json(['error' => 'Er is momenteel geen actief toernooi.'], 404);
        $limit = min(25, max(1, (int)$tournament['upcoming_match_count']));
        $upcoming = $db->prepare("SELECT m.id, m.round_number, m.bracket_position, m.scheduled_at, c.name AS court, p1.name AS player_one, p2.name AS player_two
            FROM matches m LEFT JOIN courts c ON c.id = m.court_id
            LEFT JOIN players p1 ON p1.id = m.player_one_id LEFT JOIN players p2 ON p2.id = m.player_two_id
            WHERE m.tournament_id = ? AND m.status = 'scheduled' ORDER BY m.scheduled_at ASC LIMIT {$limit}");
        $upcoming->execute([(int)$tournament['id']]);
        $featuredRound = $db->prepare("SELECT MIN(round_number) FROM matches WHERE tournament_id = ? AND round_number >= ? AND status <> 'complete' AND (player_one_id IS NOT NULL OR player_two_id IS NOT NULL)");
        $featuredRound->execute([(int)$tournament['id'], (int)$tournament['final_round_starts_at']]);
        $featuredRoundNumber = (int)$featuredRound->fetchColumn();
        $featured = null;
        if ($featuredRoundNumber > 0) {
            $roundCountStatement = $db->prepare('SELECT MAX(round_number) FROM matches WHERE tournament_id = ?');
            $roundCountStatement->execute([(int)$tournament['id']]);
            $featuredMatches = $db->prepare("SELECT m.id, m.round_number, m.bracket_position, m.scheduled_at, c.name AS court, p1.name AS player_one, p2.name AS player_two
                FROM matches m LEFT JOIN courts c ON c.id = m.court_id LEFT JOIN players p1 ON p1.id = m.player_one_id LEFT JOIN players p2 ON p2.id = m.player_two_id
                WHERE m.tournament_id = ? AND m.round_number = ? ORDER BY m.bracket_position");
            $featuredMatches->execute([(int)$tournament['id'], $featuredRoundNumber]);
            $featured = ['round_number' => $featuredRoundNumber, 'round_count' => (int)$roundCountStatement->fetchColumn(), 'matches' => $featuredMatches->fetchAll()];
        }
        jsonWithEtag(['tournament' => publicTournament($tournament), 'upcoming_matches' => $upcoming->fetchAll(), 'featured_round' => $featured, 'slides' => presentationSlidesPayload($db, (int)$tournament['id'], true)]);
    }

    if ($method === 'GET' && $path === '/api/public/tournament-page') {
        $tournament = publicEdition($db);
        if (!$tournament) Http::json(['error' => 'Er is momenteel geen openbaar toernooi.'], 404);
        jsonWithEtag(publicTournamentPagePayload($db, $tournament));
    }

    if ($method === 'POST' && $path === '/api/players/access-link') {
        RateLimiter::check($db, 'player-access-link', Http::ip(), 5, 30);
        $data = Http::input();
        assertFieldLengths($data, ['email']);
        $email = strtolower(trim((string)($data['email'] ?? '')));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) Http::json(['error' => 'Vul een geldig e-mailadres in.'], 422);
        // Known and unknown addresses must be indistinguishable: any failure is logged, never returned.
        try {
            $statement = $db->prepare("SELECT p.id, p.name, p.email, p.tournament_id, t.name AS tournament_name FROM players p JOIN tournaments t ON t.id = p.tournament_id
                WHERE p.email = ? AND p.registration_status IN ('payment_pending','confirmed') AND t.status IN ('registration','live')
                ORDER BY t.starts_at DESC, (p.registration_status = 'confirmed') DESC, p.id DESC LIMIT 1");
            $statement->execute([$email]);
            $player = $statement->fetch();
            if ($player) {
                $token = Auth::issuePlayerToken($db, (int)$player['id']);
                $manageUrl = Urls::frontend('/mijn-inschrijving?token=' . $token);
                $subject = 'Beheer je inschrijving voor ' . $player['tournament_name'];
                $html = '<h1>Je persoonlijke inschrijflink</h1><p>Hallo ' . htmlspecialchars($player['name']) . ', via onderstaande knop kun je jouw inschrijving bekijken en wijzigen.</p><p><a href="' . htmlspecialchars($manageUrl) . '">Beheer mijn inschrijving</a></p><p>Deze link is eenmalig te gebruiken en 30 minuten geldig. Heb je deze e-mail niet aangevraagd, dan kun je hem negeren.</p>';
                $mailStatus = sendTransactionalEmail($db, (int)$player['tournament_id'], null, 'player_access_link', $player['email'], $subject, $html, ['player_id' => (int)$player['id']]);
                Audit::record($db, 'player.access_link_requested', 'player', (int)$player['id'], null, (int)$player['tournament_id'], ['email_status' => $mailStatus]);
            }
        } catch (Throwable $exception) {
            error_log('Player access link failed: ' . $exception->getMessage());
        }
        Http::json(['sent' => true], 202);
    }

    if ($method === 'GET' && $path === '/api/players/me') {
        $token = (string)($_GET['token'] ?? '');
        if (strlen($token) !== 64) Http::json(['error' => 'Deze link is ongeldig.'], 422);
        $statement = $db->prepare("SELECT p.name, p.email, p.phone, p.date_of_birth, p.knltb_number, p.singles_rating, p.doubles_rating, p.no_association_membership = 1 AS no_tennis_association_membership, p.entrance_song_query, p.entrance_song_url, p.registration_status, t.name AS tournament_name, pat.expires_at FROM player_access_tokens pat JOIN players p ON p.id = pat.player_id JOIN tournaments t ON t.id = p.tournament_id WHERE pat.token_hash = ? AND pat.purpose = 'manage' AND pat.used_at IS NULL AND pat.expires_at > NOW() LIMIT 1");
        $statement->execute([hash('sha256', $token)]);
        $player = $statement->fetch();
        if (!$player) Http::json(['error' => 'Deze link is gebruikt, verlopen of ongeldig. Vraag een nieuwe link aan.'], 410);
        $player['no_tennis_association_membership'] = (bool)$player['no_tennis_association_membership'];
        Http::json(['player' => $player]);
    }

    if ($method === 'PATCH' && $path === '/api/players/me') {
        $data = Http::input();
        assertFieldLengths($data, ['token', 'name', 'phone', 'date_of_birth', 'knltb_number', 'singles_rating', 'doubles_rating', 'entrance_song_query', 'entrance_song_url']);
        $token = (string)($data['token'] ?? '');
        if (strlen($token) !== 64) Http::json(['error' => 'Deze link is ongeldig.'], 422);
        foreach (['name', 'phone', 'date_of_birth', 'entrance_song_query'] as $field) {
            if (trim((string)($data[$field] ?? '')) === '') Http::json(['error' => "{$field} is verplicht."], 422);
        }
        $db->beginTransaction();
        $statement = $db->prepare("SELECT pat.id AS token_id, pat.player_id, p.tournament_id, p.no_association_membership, p.entrance_song_query, p.entrance_song_url, t.starts_at, t.timezone FROM player_access_tokens pat JOIN players p ON p.id = pat.player_id JOIN tournaments t ON t.id = p.tournament_id WHERE pat.token_hash = ? AND pat.purpose = 'manage' AND pat.used_at IS NULL AND pat.expires_at > NOW() LIMIT 1 FOR UPDATE");
        $statement->execute([hash('sha256', $token)]);
        $access = $statement->fetch();
        if (!$access) {
            $db->rollBack();
            Http::json(['error' => 'Deze link is gebruikt, verlopen of ongeldig. Vraag een nieuwe link aan.'], 410);
        }
        $noMembership = noMembershipDeclared($data, (bool)$access['no_association_membership']);
        if ($qualificationError = playingQualificationError($data, $noMembership)) {
            $db->rollBack();
            Http::json(['error' => $qualificationError], 422);
        }
        $birthDate = DateTimeImmutable::createFromFormat('!Y-m-d', (string)$data['date_of_birth']);
        $startDate = new DateTimeImmutable($access['starts_at'], new DateTimeZone($access['timezone']));
        if (!$birthDate || $birthDate->modify('+18 years') > $startDate) {
            $db->rollBack();
            Http::json(['error' => 'Je moet op de toernooidatum minimaal 18 jaar zijn.'], 422);
        }
        // A newly picked Spotify track replaces the link; new song text without a track clears it,
        // so the link never points at a different song than the text.
        $songQuery = trim((string)$data['entrance_song_query']);
        $songUrl = array_key_exists('entrance_song_url', $data) ? validSpotifyTrackUrl($data['entrance_song_url']) : $access['entrance_song_url'];
        if ($songQuery !== $access['entrance_song_query'] && !validSpotifyTrackUrl($data['entrance_song_url'] ?? null)) $songUrl = null;
        $db->prepare('UPDATE players SET name = ?, phone = ?, date_of_birth = ?, age_verified_at = NOW(), knltb_number = ?, singles_rating = ?, doubles_rating = ?, no_association_membership = ?, entrance_song_query = ?, entrance_song_url = ? WHERE id = ?')->execute([
            trim((string)$data['name']), trim((string)$data['phone']), $birthDate->format('Y-m-d'),
            trim((string)($data['knltb_number'] ?? '')) ?: null, trim((string)($data['singles_rating'] ?? '')) ?: null,
            trim((string)($data['doubles_rating'] ?? '')) ?: null, $noMembership ? 1 : 0, $songQuery, $songUrl, (int)$access['player_id'],
        ]);
        $db->prepare('UPDATE player_access_tokens SET used_at = NOW() WHERE id = ? AND used_at IS NULL')->execute([(int)$access['token_id']]);
        Audit::record($db, 'player.self_service_updated', 'player', (int)$access['player_id'], null, (int)$access['tournament_id']);
        $db->commit();
        Http::json(['updated' => true]);
    }

    if ($method === 'POST' && $path === '/api/waitlist') {
        RateLimiter::check($db, 'waitlist', Http::ip(), 8, 30);
        $data = Http::input();
        if (!empty($data['website'])) Http::json(['received' => true], 202);
        assertFieldLengths($data, ['name', 'email']);
        $name = trim((string)($data['name'] ?? ''));
        $email = strtolower(trim((string)($data['email'] ?? '')));
        if ($name === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) Http::json(['error' => 'Vul je naam en een geldig e-mailadres in.'], 422);
        $tournament = $db->query("SELECT * FROM tournaments WHERE status = 'registration' ORDER BY starts_at LIMIT 1")->fetch();
        if (!$tournament) Http::json(['error' => 'De inschrijving is gesloten.'], 409);
        $deadline = new DateTimeImmutable($tournament['registration_deadline_at'], new DateTimeZone($tournament['timezone']));
        if ($deadline <= new DateTimeImmutable('now', new DateTimeZone($tournament['timezone']))) Http::json(['error' => 'De inschrijfdeadline is verstreken.'], 409);
        $occupied = occupiedRegistrationSpots($db, (int)$tournament['id']);
        $reserved = reservedSponsorSpots($db, (int)$tournament['id']);
        if ($occupied + $reserved < (int)$tournament['capacity']) Http::json(['error' => 'Er is momenteel nog een publieke plek beschikbaar. Je kunt je direct inschrijven.'], 409);
        // Positions are handed out under a lock on the edition, so simultaneous joins get distinct positions.
        $db->beginTransaction();
        $db->prepare('SELECT id FROM tournaments WHERE id = ? FOR UPDATE')->execute([(int)$tournament['id']]);
        $existing = $db->prepare('SELECT id, status, position FROM waitlist_entries WHERE tournament_id = ? AND email = ? LIMIT 1');
        $existing->execute([(int)$tournament['id'], $email]);
        $entry = $existing->fetch();
        if ($entry && !in_array($entry['status'], ['removed', 'expired'], true)) {
            $db->rollBack();
            Http::json(['joined' => true], 202);
        }
        $position = (int)$db->query('SELECT COALESCE(MAX(position), 0) + 1 FROM waitlist_entries WHERE tournament_id = ' . (int)$tournament['id'])->fetchColumn();
        if ($entry) {
            $db->prepare("UPDATE waitlist_entries SET name = ?, status = 'waiting', position = ?, invitation_token_hash = NULL, invited_at = NULL, invitation_expires_at = NULL WHERE id = ?")
                ->execute([$name, $position, (int)$entry['id']]);
            $entryId = (int)$entry['id'];
        } else {
            $db->prepare('INSERT INTO waitlist_entries (tournament_id, name, email, position) VALUES (?, ?, ?, ?)')->execute([(int)$tournament['id'], $name, $email, $position]);
            $entryId = (int)$db->lastInsertId();
        }
        Audit::record($db, 'waitlist.joined', 'waitlist_entry', $entryId, null, (int)$tournament['id'], ['position' => $position]);
        $db->commit();
        Http::json(['joined' => true], 202);
    }

    if ($method === 'GET' && $path === '/api/waitlist/invitation') {
        $token = (string)($_GET['token'] ?? '');
        if (strlen($token) !== 64) Http::json(['error' => 'Deze uitnodiging is ongeldig.'], 422);
        $statement = $db->prepare("SELECT w.id, w.name, w.email, w.invitation_expires_at, t.name AS tournament_name FROM waitlist_entries w JOIN tournaments t ON t.id = w.tournament_id WHERE w.invitation_token_hash = ? AND w.status = 'invited' AND w.invitation_expires_at > NOW() LIMIT 1");
        $statement->execute([hash('sha256', $token)]);
        $invitation = $statement->fetch();
        if (!$invitation) Http::json(['error' => 'Deze uitnodiging is gebruikt, verlopen of ongeldig.'], 410);
        Http::json(['invitation' => $invitation]);
    }

    if ($method === 'GET' && $path === '/api/admin/waitlist') {
        Auth::requireRole($db, ['administrator']);
        $tournamentId = max(1, (int)($_GET['tournament_id'] ?? 1));
        // Reading changes nothing: a lapsed invitation shows as expired here, and bin/maintenance.php stores it.
        $statement = $db->prepare(
            "SELECT id, name, email, position,
                    IF(status = 'invited' AND invitation_expires_at <= NOW(), 'expired', status) AS status,
                    invited_at, invitation_expires_at, created_at
             FROM waitlist_entries WHERE tournament_id = ? ORDER BY position"
        );
        $statement->execute([$tournamentId]);
        Http::json(['entries' => $statement->fetchAll()]);
    }

    if ($method === 'POST' && preg_match('#^/api/admin/waitlist/(\d+)/invite$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $entryId = (int)$matches[1];
        $db->beginTransaction();
        $statement = $db->prepare('SELECT w.*, t.name AS tournament_name, t.capacity FROM waitlist_entries w JOIN tournaments t ON t.id = w.tournament_id WHERE w.id = ? FOR UPDATE');
        $statement->execute([$entryId]);
        $entry = $statement->fetch();
        if (!$entry || !in_array($entry['status'], ['waiting', 'expired', 'invited'], true)) Http::json(['error' => 'Deze wachtlijstinschrijving kan niet worden uitgenodigd.'], 409);
        $occupied = occupiedRegistrationSpots($db, (int)$entry['tournament_id'], $entryId);
        $reserved = reservedSponsorSpots($db, (int)$entry['tournament_id']);
        if ($occupied + $reserved >= (int)$entry['capacity']) Http::json(['error' => 'Er is nog geen publieke plek vrij om voor deze uitnodiging te reserveren.'], 409);
        $token = bin2hex(random_bytes(32));
        $expiresAt = (new DateTimeImmutable('+48 hours'))->format('Y-m-d H:i:s');
        $db->prepare("UPDATE waitlist_entries SET status = 'invited', invitation_token_hash = ?, invited_at = NOW(), invitation_expires_at = ? WHERE id = ?")
            ->execute([hash('sha256', $token), $expiresAt, $entryId]);
        $inviteUrl = Urls::frontend('/inschrijven?uitnodiging=' . $token);
        $subject = 'Er is een plek vrij voor ' . $entry['tournament_name'];
        $html = '<h1>Je kunt je inschrijven</h1><p>Hallo ' . htmlspecialchars($entry['name']) . ', er is een plek vrijgekomen voor ' . htmlspecialchars($entry['tournament_name']) . '.</p><p><a href="' . htmlspecialchars($inviteUrl) . '">Schrijf je binnen 48 uur in</a></p>';
        $mailStatus = sendTransactionalEmail($db, (int)$entry['tournament_id'], (int)$user['id'], 'waitlist_invitation', $entry['email'], $subject, $html, ['waitlist_entry_id' => $entryId, 'expires_at' => $expiresAt]);
        Audit::record($db, 'waitlist.invited', 'waitlist_entry', $entryId, $user['id'], (int)$entry['tournament_id'], ['email_status' => $mailStatus]);
        $db->commit();
        $response = ['invited' => true, 'expires_at' => $expiresAt, 'email_status' => $mailStatus];
        if (getenv('APP_ENV') === 'local') $response['invite_url'] = $inviteUrl;
        Http::json($response);
    }

    if ($method === 'DELETE' && preg_match('#^/api/admin/waitlist/(\d+)$#', $path, $matches)) {
        $user = Auth::requireRole($db, ['administrator']);
        Auth::verifyCsrf($user);
        $statement = $db->prepare("UPDATE waitlist_entries SET status = 'removed', invitation_token_hash = NULL, invitation_expires_at = NULL WHERE id = ? AND status <> 'registered'");
        $statement->execute([(int)$matches[1]]);
        if ($statement->rowCount() === 0) Http::json(['error' => 'Wachtlijstinschrijving niet gevonden of al geregistreerd.'], 404);
        Audit::record($db, 'waitlist.removed', 'waitlist_entry', (int)$matches[1], $user['id']);
        Http::json(['removed' => true]);
    }

    if ($method === 'POST' && $path === '/api/registrations') {
        $data = Http::input();
        if (!empty($data['website'])) Http::json(['received' => true], 202);
        RateLimiter::check($db, 'registration', Http::ip(), 10, 30);
        $tournament = $db->query("SELECT * FROM tournaments WHERE status = 'registration' ORDER BY starts_at LIMIT 1")->fetch();
        if (!$tournament) Http::json(['error' => 'De inschrijving is gesloten.'], 409);
        $tournamentId = (int)$tournament['id'];

        foreach (['name','email','phone','date_of_birth','entrance_song_query'] as $field) {
            if (is_array($data[$field] ?? null) || trim((string)($data[$field] ?? '')) === '') Http::json(['error' => "{$field} is verplicht", 'field' => $field], 422);
        }
        assertFieldLengths($data, array_keys(PUBLIC_FIELD_LIMITS));
        if (!filter_var($data['email'], FILTER_VALIDATE_EMAIL)) Http::json(['error' => 'Vul een geldig e-mailadres in.'], 422);
        $email = strtolower(trim((string)$data['email']));
        $noMembership = noMembershipDeclared($data);
        if ($qualificationError = playingQualificationError($data, $noMembership)) Http::json(['error' => $qualificationError], 422);
        if (empty($data['accept_privacy']) || empty($data['accept_terms'])) Http::json(['error' => 'Accepteer de privacyverklaring en toernooivoorwaarden.'], 422);

        $birthDate = DateTimeImmutable::createFromFormat('!Y-m-d', (string)$data['date_of_birth']);
        $startDate = new DateTimeImmutable($tournament['starts_at'], new DateTimeZone($tournament['timezone']));
        if (!$birthDate || $birthDate->modify('+18 years') > $startDate) Http::json(['error' => 'Je moet op de toernooidatum minimaal 18 jaar zijn.'], 422);
        $invitation = null;
        $invitationToken = (string)($data['invitation_token'] ?? '');
        if ($invitationToken !== '') {
            $invited = $db->prepare("SELECT * FROM waitlist_entries WHERE tournament_id = ? AND invitation_token_hash = ? AND status = 'invited' AND invitation_expires_at > NOW() LIMIT 1");
            $invited->execute([$tournamentId, hash('sha256', $invitationToken)]);
            $invitation = $invited->fetch();
            if (!$invitation || $email !== strtolower($invitation['email'])) Http::json(['error' => 'Deze wachtlijstuitnodiging is ongeldig of hoort bij een ander e-mailadres.'], 410);
        }
        // The deadline applies to everyone except a valid waitlist invitation, which carries its own expiry.
        $deadline = new DateTimeImmutable($tournament['registration_deadline_at'], new DateTimeZone($tournament['timezone']));
        if (!$invitation && $deadline <= new DateTimeImmutable('now', new DateTimeZone($tournament['timezone']))) {
            Http::json(['error' => 'De inschrijfdeadline is verstreken.'], 409);
        }

        // One active registration per email. A repeat submit during an open checkout gets the same checkout.
        $existing = activeRegistration($db, $tournamentId, $email);
        if ($existing && $existing['registration_status'] === 'payment_pending' && $existing['provider_payment_id'] && !(bool)$existing['reservation_active']) {
            // Settle the lapsed attempt first: it may have been paid, or it can be expired.
            reconcileMolliePayment($db, PaymentGateway::get($existing['provider_payment_id']), (int)$existing['payment_id']);
            $existing = activeRegistration($db, $tournamentId, $email);
        }
        if ($existing && $existing['registration_status'] === 'confirmed') {
            Http::json(['error' => 'Je bent al ingeschreven met dit e-mailadres. Vraag een persoonlijke link aan om je inschrijving te bekijken.', 'already_registered' => true], 409);
        }
        if ($existing && (bool)$existing['reservation_active']) {
            if ($existing['checkout_url']) Http::json(['checkout_url' => $existing['checkout_url'], 'existing' => true]);
            Http::json(['error' => 'Je inschrijving wordt nog aangemaakt. Probeer het over een paar seconden opnieuw.'], 409);
        }
        if ($existing) {
            // Lapsed and not paid (or never reached Mollie): give the email free for a new attempt.
            $db->prepare("UPDATE players SET registration_status = 'expired', payment_reservation_expires_at = NULL WHERE id = ? AND registration_status = 'payment_pending'")
                ->execute([(int)$existing['player_id']]);
        }

        // Phase 1: reserve the seat. Counting happens under a lock on the edition, so two requests can
        // never both take the last seat. Nothing slow (Mollie) runs while the lock is held.
        $idempotencyKey = uuid4();
        try {
            $db->beginTransaction();
            $db->prepare('SELECT id FROM tournaments WHERE id = ? FOR UPDATE')->execute([$tournamentId]);
            $occupied = occupiedRegistrationSpots($db, $tournamentId, $invitation ? (int)$invitation['id'] : null);
            $reserved = reservedSponsorSpots($db, $tournamentId);
            if (!$invitation && $occupied + $reserved >= (int)$tournament['capacity']) {
                $db->rollBack();
                Http::json(['error' => 'De publieke plekken zijn vol. Schrijf je in voor de wachtlijst.'], 409);
            }
            $statement = $db->prepare("INSERT INTO players (
                tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, singles_rating, doubles_rating, no_association_membership,
                entrance_song_query, entrance_song_url, registration_status, payment_reservation_expires_at, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at
            ) VALUES (?, ?, ?, ?, ?, NOW(), ?, ?, ?, ?, ?, ?, 'payment_pending', DATE_ADD(NOW(), INTERVAL 15 MINUTE), ?, NOW(), ?, NOW())");
            $statement->execute([
                $tournamentId, trim((string)$data['name']), $email, trim((string)$data['phone']), $birthDate->format('Y-m-d'),
                trim((string)($data['knltb_number'] ?? '')) ?: null, trim((string)($data['singles_rating'] ?? '')) ?: null, trim((string)($data['doubles_rating'] ?? '')) ?: null,
                $noMembership ? 1 : 0,
                trim((string)$data['entrance_song_query']), validSpotifyTrackUrl($data['entrance_song_url'] ?? null), $tournament['privacy_version'], $tournament['terms_version'],
            ]);
            $playerId = (int)$db->lastInsertId();
            $db->prepare("INSERT INTO payments (player_id, provider, idempotency_key, amount_cents, currency, status) VALUES (?, 'mollie', ?, ?, ?, 'creating')")
                ->execute([$playerId, $idempotencyKey, (int)$tournament['registration_price_cents'], $tournament['currency']]);
            $paymentRowId = (int)$db->lastInsertId();
            if ($invitation) $db->prepare("UPDATE waitlist_entries SET status = 'registered', invitation_token_hash = NULL WHERE id = ?")->execute([(int)$invitation['id']]);
            $statusToken = Auth::issuePlayerToken($db, $playerId, 'payment_retry', '+24 hours');
            Audit::record($db, 'registration.started', 'player', $playerId, null, $tournamentId);
            $db->commit();
        } catch (PDOException $exception) {
            if ($db->inTransaction()) $db->rollBack();
            // The unique key on active registrations: a parallel submit for this email won the race.
            if ($exception->getCode() !== '23000') throw $exception;
            $winner = activeRegistration($db, $tournamentId, $email);
            if ($winner && $winner['checkout_url']) Http::json(['checkout_url' => $winner['checkout_url'], 'existing' => true]);
            Http::json(['error' => 'Er loopt al een inschrijving voor dit e-mailadres. Probeer het over een paar seconden opnieuw.'], 409);
        }

        // Phase 2: create the Mollie payment outside any transaction.
        $paymentParameters = [
            'amount' => ['currency' => $tournament['currency'], 'value' => number_format(((int)$tournament['registration_price_cents']) / 100, 2, '.', '')],
            'description' => "{$tournament['name']} inschrijving #{$playerId}",
            'redirectUrl' => Urls::frontend('/inschrijven/bevestiging?token=' . $statusToken),
            'method' => 'ideal',
            'metadata' => ['player_id' => $playerId, 'tournament_id' => $tournamentId],
        ];
        if (getenv('APP_ENV') !== 'local') $paymentParameters['webhookUrl'] = Urls::api('/payments/mollie-webhook');
        try {
            $payment = PaymentGateway::create($paymentParameters, $idempotencyKey);
        } catch (Throwable $exception) {
            error_log('Mollie payment creation failed: ' . $exception->getMessage());
            // Release the seat and the email at once, and give a used waitlist invitation back.
            $db->prepare("UPDATE payments SET status = 'failed' WHERE id = ?")->execute([$paymentRowId]);
            $db->prepare("UPDATE players SET registration_status = 'expired', payment_reservation_expires_at = NULL WHERE id = ?")->execute([$playerId]);
            if ($invitation) $db->prepare("UPDATE waitlist_entries SET status = 'invited', invitation_token_hash = ? WHERE id = ?")->execute([hash('sha256', $invitationToken), (int)$invitation['id']]);
            Audit::record($db, 'registration.payment_failed', 'player', $playerId, null, $tournamentId);
            Http::json(['error' => 'De betaling kon niet worden gestart. Je plek is vrijgegeven; probeer het zo opnieuw.'], 502);
        }

        // Phase 3: remember the payment, so a repeat submit and the webhook can find it.
        $db->prepare('UPDATE payments SET provider_payment_id = ?, status = ?, checkout_url = ? WHERE id = ?')
            ->execute([$payment->id, $payment->status, $payment->getCheckoutUrl(), $paymentRowId]);
        Http::json(['checkout_url' => $payment->getCheckoutUrl()], 201);
    }

    if ($method === 'GET' && $path === '/api/payments/status') {
        $token = (string)($_GET['token'] ?? '');
        if (strlen($token) !== 64) Http::json(['error' => 'Ongeldige betaallink.'], 422);
        $lookup = $db->prepare("SELECT py.id, py.provider_payment_id, py.status FROM player_access_tokens pat JOIN payments py ON py.player_id = pat.player_id
            WHERE pat.token_hash = ? AND pat.purpose = 'payment_retry' AND pat.expires_at > NOW() ORDER BY py.id DESC LIMIT 1");
        $lookup->execute([hash('sha256', $token)]);
        $found = $lookup->fetch();
        if (!$found) Http::json(['error' => 'Deze betaallink is ongeldig of verlopen.'], 410);
        // Answer from the stored state. Ask Mollie at most once per 30 seconds per payment, and only
        // while it is still open; the webhook normally gets there first.
        if ($found['provider_payment_id'] && in_array($found['status'], ['open', 'pending', 'authorized'], true)) {
            $claim = $db->prepare('UPDATE payments SET last_checked_at = NOW() WHERE id = ? AND (last_checked_at IS NULL OR last_checked_at <= NOW() - INTERVAL 30 SECOND)');
            $claim->execute([(int)$found['id']]);
            if ($claim->rowCount() === 1) reconcileMolliePayment($db, PaymentGateway::get($found['provider_payment_id']), (int)$found['id']);
        }
        $statement = $db->prepare('SELECT py.status, py.amount_cents, p.name AS player_name, p.registration_status, t.name AS tournament_name
            FROM payments py JOIN players p ON p.id = py.player_id JOIN tournaments t ON t.id = p.tournament_id WHERE py.id = ?');
        $statement->execute([(int)$found['id']]);
        $stored = $statement->fetch();
        Http::json(['payment' => [
            'status' => $stored['status'],
            'registration_status' => $stored['registration_status'],
            'player_name' => $stored['player_name'],
            'tournament_name' => $stored['tournament_name'],
            'amount' => '€ ' . number_format(((int)$stored['amount_cents']) / 100, 2, ',', '.'),
        ]]);
    }

    if ($method === 'POST' && $path === '/api/payments/mollie-webhook') {
        $paymentId = $_POST['id'] ?? null;
        if (!is_string($paymentId) || $paymentId === '' || strlen($paymentId) > 100) Http::json(['error' => 'Payment ID ontbreekt'], 400);
        // Only ids we created are looked up at Mollie; anything else is acknowledged and ignored.
        $statement = $db->prepare('SELECT id FROM payments WHERE provider_payment_id = ?');
        $statement->execute([$paymentId]);
        $paymentRowId = $statement->fetchColumn();
        if ($paymentRowId === false) Http::json(['received' => true]);
        reconcileMolliePayment($db, PaymentGateway::get($paymentId), (int)$paymentRowId);
        Http::json(['received' => true]);
    }

    Http::json(['error' => 'Route niet gevonden'], 404);
} catch (Throwable $error) {
    if (isset($db) && $db->inTransaction()) $db->rollBack();
    error_log($error->getMessage());
    Http::json(['error' => in_array(getenv('APP_ENV'), ['local', 'testing'], true) ? $error->getMessage() : 'Interne serverfout'], 500);
}
