<?php

declare(strict_types=1);

// Registration, payment and mail functions shared by the API (public/index.php) and the CLI
// scripts in bin/ (such as bin/maintenance.php). Loaded by bootstrap.php.

use Matchpoint\Audit;
use Matchpoint\MailQueue;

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

/**
 * Applies Mollie's state to one stored payment. Runs under a lock on the payment row, so a webhook
 * and a status poll arriving together confirm the player, send the email and write the audit entry
 * exactly once. The emails are queued in the same transaction and sent by bin/send-mail.php.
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
    if ($outcome === 'confirmed') {
        MailQueue::enqueue($db, 'payment_confirmation', (string)$stored['email'], 'Je inschrijving voor ' . $stored['tournament_name'] . ' is bevestigd',
            ['payment_id' => (int)$stored['id'], 'player_id' => $playerId], $tournamentId, null);
    } elseif ($outcome === 'refund_required') {
        $administrators = $db->query("SELECT email FROM users WHERE role = 'administrator' AND is_active = 1")->fetchAll(PDO::FETCH_COLUMN);
        foreach ($administrators as $email) {
            MailQueue::enqueue($db, 'refund_required_notice', (string)$email, 'Terugbetaling nodig: betaling na verlopen reservering',
                ['payment_id' => (int)$stored['id'], 'player_id' => $playerId], $tournamentId, null);
        }
    }
    $db->commit();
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
