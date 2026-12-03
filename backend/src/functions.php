<?php

declare(strict_types=1);

// Registration, payment and mail functions shared by the API (public/index.php) and the CLI
// scripts in bin/ (such as bin/maintenance.php). Loaded by bootstrap.php.

use Matchpoint\Audit;
use Matchpoint\Auth;
use Matchpoint\Mail;
use Matchpoint\RequestLog;
use Matchpoint\Urls;

function reservedSponsorSpots(PDO $db, int $tournamentId): int
{
    $statement = $db->prepare(
        "SELECT COALESCE(s.player_limit_override, st.included_players) AS player_limit, COUNT(p.id) AS player_count
         FROM sponsors s JOIN sponsor_tiers st ON st.id = s.tier_id
         LEFT JOIN players p ON p.sponsor_id = s.id AND p.registration_status = 'confirmed'
         WHERE s.tournament_id = ? AND s.is_active = 1
         GROUP BY s.id, st.id"
    );
    $statement->execute([$tournamentId]);
    $reserved = 0;
    foreach ($statement->fetchAll() as $sponsor) {
        $reserved += max(0, (int)$sponsor['player_limit'] - (int)$sponsor['player_count']);
    }
    return $reserved;
}

function occupiedRegistrationSpots(PDO $db, int $tournamentId, ?int $excludedWaitlistEntryId = null): int
{
    $sql = "SELECT
        (SELECT COUNT(*) FROM players WHERE tournament_id = ? AND (registration_status = 'confirmed' OR (registration_status = 'payment_pending' AND payment_reservation_expires_at > NOW()))) +
        (SELECT COUNT(*) FROM waitlist_entries WHERE tournament_id = ? AND status = 'invited' AND invitation_expires_at > NOW()";
    $parameters = [$tournamentId, $tournamentId];
    if ($excludedWaitlistEntryId !== null) {
        $sql .= ' AND id <> ?';
        $parameters[] = $excludedWaitlistEntryId;
    }
    $statement = $db->prepare($sql . ')');
    $statement->execute($parameters);
    return (int)$statement->fetchColumn();
}

function sendTransactionalEmail(PDO $db, ?int $tournamentId, ?int $userId, string $messageType, string $recipient, string $subject, string $html, array $metadata): string
{
    Mail::assertMessageType($messageType);
    $metadata = Mail::safeMetadata($metadata);
    Mail::captureForTests($messageType, $recipient, $subject, $html);
    $apiKey = trim((string)getenv('BREVO_API_KEY'));
    $status = 'queued';
    $providerId = null;
    if ($apiKey !== '' && !str_contains($apiKey, 'xxxxxxxx')) {
        $payload = json_encode([
            'sender' => ['name' => getenv('BREVO_FROM_NAME') ?: 'Matchpoint Tournament', 'email' => getenv('BREVO_FROM_EMAIL') ?: 'info@matchpointtournament.nl'],
            'to' => [['email' => $recipient]],
            'subject' => $subject,
            'htmlContent' => '<div style="margin:0;background:#f5f1f5;padding:32px;font-family:Arial,sans-serif;color:#2b1f2c"><div style="max-width:620px;margin:auto;background:#fff;border-radius:14px;overflow:hidden"><div style="height:10px;background:#ff0065"></div><div style="padding:30px"><p style="margin:0 0 24px;color:#400046;font-weight:800;letter-spacing:1px">MATCHPOINT TOURNAMENT</p>' . $html . '<p style="margin:30px 0 0;padding-top:20px;border-top:1px solid #eee;color:#756d76;font-size:12px">TVA Arkel · Hoefpad 5, 4241 DT Arkel</p></div></div></div>',
        ], JSON_THROW_ON_ERROR);
        $context = stream_context_create(['http' => ['method' => 'POST', 'header' => "Content-Type: application/json\r\napi-key: {$apiKey}\r\n", 'content' => $payload, 'timeout' => 10, 'ignore_errors' => true]]);
        $response = RequestLog::measure('brevo', static fn() => @file_get_contents('https://api.brevo.com/v3/smtp/email', false, $context));
        $result = $response ? json_decode($response, true) : null;
        if (is_array($result) && isset($result['messageId'])) { $status = 'sent'; $providerId = (string)$result['messageId']; }
        else $status = 'failed';
    }
    $db->prepare('INSERT INTO email_messages (tournament_id, created_by, message_type, recipient_email, subject, provider_message_id, status, metadata_json, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$tournamentId, $userId, $messageType, $recipient, $subject, $providerId, $status, json_encode($metadata, JSON_UNESCAPED_SLASHES), $status === 'sent' ? date('Y-m-d H:i:s') : null]);
    return $status;
}

/**
 * Applies Mollie's state to one stored payment. Runs under a lock on the payment row, so a webhook
 * and a status poll arriving together confirm the player, send the email and write the audit entry
 * exactly once. Emails go out after the commit.
 *
 * @return string|null what changed: 'confirmed', 'refund_required', 'expired' or null
 */
function reconcileMolliePayment(PDO $db, object $payment, int $paymentRowId): ?string
{
    $db->beginTransaction();
    $statement = $db->prepare(
        'SELECT py.id, py.player_id, py.status, py.provider_payment_id, p.registration_status, p.tournament_id, p.name AS player_name, p.email,
                p.payment_reservation_expires_at IS NOT NULL AND p.payment_reservation_expires_at > NOW() AS reservation_active,
                t.name AS tournament_name, t.capacity
         FROM payments py JOIN players p ON p.id = py.player_id JOIN tournaments t ON t.id = p.tournament_id
         WHERE py.id = ? FOR UPDATE'
    );
    $statement->execute([$paymentRowId]);
    $stored = $statement->fetch();
    if (!$stored) {
        $db->rollBack();
        return null;
    }
    $wasPaid = $stored['status'] === 'paid';
    $db->prepare("UPDATE payments SET status = ?, paid_at = IF(? = 'paid', COALESCE(paid_at, NOW()), paid_at), last_checked_at = NOW() WHERE id = ?")
        ->execute([$payment->status, $payment->status, (int)$stored['id']]);
    $playerId = (int)$stored['player_id'];
    $tournamentId = (int)$stored['tournament_id'];
    $outcome = null;

    if ($payment->status === 'paid' && !$wasPaid && $stored['registration_status'] !== 'confirmed') {
        $onTime = $stored['registration_status'] === 'payment_pending' && (bool)$stored['reservation_active'];
        $seatFree = $onTime;
        if (!$onTime && in_array($stored['registration_status'], ['payment_pending', 'expired'], true)) {
            // Paid after the reservation lapsed: confirm only if a public seat is still free.
            $db->prepare('SELECT id FROM tournaments WHERE id = ? FOR UPDATE')->execute([$tournamentId]);
            $occupied = occupiedRegistrationSpots($db, $tournamentId) + reservedSponsorSpots($db, $tournamentId);
            $seatFree = $occupied < (int)$stored['capacity'];
        }
        if ($seatFree) {
            $db->prepare("UPDATE players SET registration_status = 'confirmed', payment_reservation_expires_at = NULL WHERE id = ?")->execute([$playerId]);
            Audit::record($db, 'payment.paid', 'payment', (int)$stored['id'], null, $tournamentId, ['provider_payment_id' => $payment->id, 'late' => !$onTime]);
            $outcome = 'confirmed';
        } else {
            $db->prepare("UPDATE players SET registration_status = 'refund_required', payment_reservation_expires_at = NULL WHERE id = ?")->execute([$playerId]);
            Audit::record($db, 'payment.refund_required', 'payment', (int)$stored['id'], null, $tournamentId, [
                'provider_payment_id' => $payment->id,
                'previous_status' => $stored['registration_status'],
            ]);
            $outcome = 'refund_required';
        }
    } elseif (in_array($payment->status, ['expired', 'canceled', 'failed'], true)
        && $stored['registration_status'] === 'payment_pending' && !(bool)$stored['reservation_active']) {
        $db->prepare("UPDATE players SET registration_status = 'expired', payment_reservation_expires_at = NULL WHERE id = ?")->execute([$playerId]);
        Audit::record($db, 'registration.expired', 'player', $playerId, null, $tournamentId, ['payment_status' => $payment->status]);
        $outcome = 'expired';
    }
    $db->commit();

    if ($outcome === 'confirmed') {
        $manageToken = Auth::issuePlayerToken($db, $playerId);
        $manageUrl = Urls::frontend('/mijn-inschrijving?token=' . $manageToken);
        $subject = 'Je inschrijving voor ' . $stored['tournament_name'] . ' is bevestigd';
        $html = '<h1>Je bent ingeschreven</h1><p>Hallo ' . htmlspecialchars($stored['player_name']) . ', je betaling is ontvangen en je inschrijving voor ' . htmlspecialchars($stored['tournament_name']) . ' is bevestigd.</p><p><a href="' . htmlspecialchars($manageUrl) . '">Bekijk of wijzig je inschrijving</a></p><p>Deze persoonlijke link is eenmalig te gebruiken en 30 minuten geldig.</p>';
        sendTransactionalEmail($db, $tournamentId, null, 'payment_confirmation', $stored['email'], $subject, $html, ['payment_id' => (int)$stored['id'], 'player_id' => $playerId]);
    } elseif ($outcome === 'refund_required') {
        $administrators = $db->query("SELECT email FROM users WHERE role = 'administrator' AND is_active = 1")->fetchAll(PDO::FETCH_COLUMN);
        $subject = 'Terugbetaling nodig: betaling na verlopen reservering';
        $html = '<h1>Terugbetaling nodig</h1><p>' . htmlspecialchars($stored['player_name']) . ' heeft voor ' . htmlspecialchars($stored['tournament_name'])
            . ' betaald nadat de reservering was verlopen, terwijl het toernooi vol was. De inschrijving staat op “Terugbetaling nodig” in het deelnemersoverzicht.</p>'
            . '<p>Mollie-betaling: ' . htmlspecialchars((string)$payment->id) . '</p>';
        foreach ($administrators as $email) {
            sendTransactionalEmail($db, $tournamentId, null, 'refund_required_notice', (string)$email, $subject, $html, ['payment_id' => (int)$stored['id'], 'player_id' => $playerId]);
        }
    }
    return $outcome;
}

/**
 * Public seats still free in an edition: capacity minus confirmed players, live payment
 * reservations, open waitlist invitations and unused sponsor allowance. One rule for public
 * registration, manual adds and reactivation. Call it inside a transaction that locks the
 * edition row (`SELECT … FROM tournaments … FOR UPDATE`), so two requests cannot both take the
 * last seat. `$excludePlayerId` leaves that player's own seat out (for a player who already holds
 * a live reservation and is now being confirmed).
 */
function availableSeats(PDO $db, int $tournamentId, ?int $excludePlayerId = null): int
{
    $capacity = $db->prepare('SELECT capacity FROM tournaments WHERE id = ?');
    $capacity->execute([$tournamentId]);
    $occupied = occupiedRegistrationSpots($db, $tournamentId) + reservedSponsorSpots($db, $tournamentId);
    if ($excludePlayerId !== null) {
        $holds = $db->prepare(
            "SELECT COUNT(*) FROM players WHERE id = ? AND tournament_id = ?
               AND (registration_status = 'confirmed' OR (registration_status = 'payment_pending' AND payment_reservation_expires_at > NOW()))"
        );
        $holds->execute([$excludePlayerId, $tournamentId]);
        $occupied -= (int)$holds->fetchColumn();
    }
    return max(0, (int)$capacity->fetchColumn() - $occupied);
}

/**
 * The playing-strength rule for every path that saves a player (registration, staff add and
 * edit, self-service): a KNLTB number, or both strengths, or the declaration of no tennis
 * association membership. Returns the error message, or null when the data qualifies.
 */
function playingQualificationError(array $data, bool $noMembership): ?string
{
    $filled = static fn(string $field): bool => trim((string)($data[$field] ?? '')) !== '';
    if ($noMembership || $filled('knltb_number') || ($filled('singles_rating') && $filled('doubles_rating'))) return null;
    return 'Vul een KNLTB bondsnummer in, beide speelsterktes, of geef aan dat je geen lid bent van de tennisbond.';
}

/** The no-membership declaration from a request, or the stored value when the request leaves it out. */
function noMembershipDeclared(array $data, bool $stored = false): bool
{
    return array_key_exists('no_tennis_association_membership', $data)
        ? (bool)$data['no_tennis_association_membership']
        : $stored;
}
