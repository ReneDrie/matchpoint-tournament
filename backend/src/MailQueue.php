<?php

declare(strict_types=1);

namespace Matchpoint;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use PDOException;
use Throwable;

/**
 * The durable email queue. Requests call `enqueue()`, which only writes rows; bin/send-mail.php
 * (and, where PHP-FPM allows it, a send attempt after the response) calls `run()`.
 *
 * A job's payload holds ids only. The body is built when the job is sent, and links that need a
 * token (manage link, invitations, password reset) get a fresh token at that moment, so no token
 * or link is ever stored. A job whose link no longer applies (the invitation was replaced, the
 * player cancelled) is cancelled instead of sent.
 *
 * Every job is claimed before it is sent (`claimed_until`), and marked `sending` right before the
 * provider call. A worker that dies leaves its claimed jobs to the next run; a job left in
 * `sending` may already have been delivered, so it is marked failed rather than sent twice.
 */
final class MailQueue
{
    public const BATCH = 20;
    public const MAX_ATTEMPTS = 5;
    public const CLAIM_SECONDS = 300;
    /** A job in `sending` for longer than this belonged to a worker that stopped mid-send. */
    public const STALE_SENDING_SECONDS = 300;

    /** @var int[] jobs enqueued by this request, for the send attempt after the response */
    private static array $enqueued = [];

    public function __construct(private PDO $db)
    {
    }

    /**
     * Records an email to send: a row in the message log (status `queued`) and a job. Writes rows
     * only, so it is safe inside a transaction: the job then exists exactly when the change that
     * caused it is committed. Returns the job id, or null when `$dedupeKey` was used before.
     *
     * @param array<string, int|string|null> $payload ids and plain values, never tokens or links
     */
    public static function enqueue(
        PDO $db,
        string $type,
        string $recipient,
        string $subject,
        array $payload,
        ?int $tournamentId,
        ?int $userId,
        ?int $campaignId = null,
        ?string $dedupeKey = null,
    ): ?int {
        Mail::assertMessageType($type);
        $payload = Mail::safeMetadata($payload);
        $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $ownTransaction = !$db->inTransaction();
        if ($ownTransaction) $db->beginTransaction();
        try {
            $db->prepare('INSERT INTO email_messages (tournament_id, created_by, message_type, recipient_email, subject, status, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
                ->execute([$tournamentId, $userId, $type, $recipient, $subject, 'queued', $json]);
            $messageId = (int)$db->lastInsertId();
            $db->prepare('INSERT INTO email_jobs (email_message_id, type, recipient, campaign_id, dedupe_key, payload_json) VALUES (?, ?, ?, ?, ?, ?)')
                ->execute([$messageId, $type, $recipient, $campaignId, $dedupeKey, $json]);
            $jobId = (int)$db->lastInsertId();
            if ($ownTransaction) $db->commit();
        } catch (PDOException $error) {
            if ($ownTransaction && $db->inTransaction()) $db->rollBack();
            if ($dedupeKey !== null && $error->getCode() === '23000') return null;
            throw $error;
        }
        self::$enqueued[] = $jobId;
        return $jobId;
    }

    /** @return int[] */
    public static function enqueuedInThisRequest(): array
    {
        return self::$enqueued;
    }

    /**
     * Sends due jobs until none are left, `$seconds` have passed or `$max` were sent.
     * With `$onlyIds` only those jobs are tried (the send attempt after a response).
     *
     * @param int[]|null $onlyIds
     * @return array<string, int>
     */
    public function run(int $seconds = 50, ?int $max = null, ?array $onlyIds = null): array
    {
        $counts = ['sent' => 0, 'retried' => 0, 'failed' => 0, 'cancelled' => 0, 'interrupted' => 0];
        if ($onlyIds === null) $counts['interrupted'] = $this->failInterrupted();
        if (!MailTransport::configured()) return $counts;
        $deadline = microtime(true) + $seconds;
        while (microtime(true) < $deadline && ($max === null || $counts['sent'] < $max)) {
            $claimed = $this->claim($onlyIds);
            if ($claimed === []) break;
            foreach ($claimed as $index => $jobId) {
                if (microtime(true) >= $deadline || ($max !== null && $counts['sent'] >= $max)) {
                    $this->release(array_slice($claimed, $index));
                    break 2;
                }
                $outcome = $this->deliver($jobId);
                if ($outcome !== null) $counts[$outcome]++;
            }
        }
        return $counts;
    }

    /**
     * Queues today's summary for every open edition with a summary address once its time has
     * passed (in the edition's time zone). The dedupe key makes a second run a no-op.
     */
    public function enqueueDailySummaries(?DateTimeImmutable $now = null): int
    {
        $editions = $this->db->query(
            "SELECT id, name, timezone, daily_summary_email, daily_summary_time FROM tournaments
             WHERE status IN ('registration', 'live') AND daily_summary_email IS NOT NULL AND daily_summary_email <> ''"
        )->fetchAll();
        $queued = 0;
        foreach ($editions as $edition) {
            $local = ($now ?? new DateTimeImmutable('now'))->setTimezone(new DateTimeZone((string)$edition['timezone']));
            if ($local->format('H:i:s') < (string)$edition['daily_summary_time']) continue;
            $date = $local->format('Y-m-d');
            $jobId = self::enqueue(
                $this->db,
                'daily_summary',
                (string)$edition['daily_summary_email'],
                'Dagoverzicht ' . $edition['name'] . ' · ' . $local->format('d-m-Y'),
                ['tournament_id' => (int)$edition['id'], 'date' => $date],
                (int)$edition['id'],
                null,
                null,
                "daily_summary:{$edition['id']}:{$date}",
            );
            if ($jobId !== null) $queued++;
        }
        return $queued;
    }

    /** Campaign progress: queued (including in progress), sent, failed and cancelled per campaign. */
    public static function campaigns(PDO $db, int $tournamentId, int $limit = 10): array
    {
        $statement = $db->prepare(
            "SELECT c.id, c.subject, c.recipient_count, c.created_at, u.name AS created_by_name,
                    SUM(j.status IN ('queued', 'sending')) AS queued,
                    SUM(j.status = 'sent') AS sent,
                    SUM(j.status = 'failed') AS failed,
                    SUM(j.status = 'cancelled') AS cancelled
             FROM email_campaigns c
             LEFT JOIN users u ON u.id = c.created_by
             LEFT JOIN email_jobs j ON j.campaign_id = c.id
             WHERE c.tournament_id = ?
             GROUP BY c.id ORDER BY c.created_at DESC, c.id DESC LIMIT " . max(1, $limit)
        );
        $statement->execute([$tournamentId]);
        return array_map(static fn(array $row): array => [
            'id' => (int)$row['id'],
            'subject' => $row['subject'],
            'recipient_count' => (int)$row['recipient_count'],
            'created_at' => $row['created_at'],
            'created_by_name' => $row['created_by_name'],
            'queued' => (int)$row['queued'],
            'sent' => (int)$row['sent'],
            'failed' => (int)$row['failed'],
            'cancelled' => (int)$row['cancelled'],
        ], $statement->fetchAll());
    }

    /** Jobs a stopped worker left in `sending`: they may have been delivered, so they are not resent. */
    private function failInterrupted(): int
    {
        $stale = $this->db->prepare(
            "SELECT id FROM email_jobs WHERE status = 'sending' AND sending_started_at < NOW() - INTERVAL " . self::STALE_SENDING_SECONDS . ' SECOND'
        );
        $stale->execute();
        $count = 0;
        foreach ($stale->fetchAll(PDO::FETCH_COLUMN) as $jobId) {
            $count += $this->finish((int)$jobId, 'failed', null, 'Verzending onderbroken; onbekend of de e-mail is aangekomen.', 'sending');
        }
        return $count;
    }

    /** @param int[]|null $onlyIds @return int[] */
    private function claim(?array $onlyIds): array
    {
        $where = "status = 'queued' AND next_attempt_at <= NOW() AND (claimed_until IS NULL OR claimed_until < NOW())";
        $parameters = [];
        if ($onlyIds !== null) {
            if ($onlyIds === []) return [];
            $where .= ' AND id IN (' . implode(',', array_fill(0, count($onlyIds), '?')) . ')';
            $parameters = array_map('intval', $onlyIds);
        }
        $this->db->beginTransaction();
        try {
            $select = $this->db->prepare("SELECT id FROM email_jobs WHERE {$where} ORDER BY next_attempt_at, id LIMIT " . self::BATCH . ' FOR UPDATE SKIP LOCKED');
            $select->execute($parameters);
            $ids = array_map('intval', $select->fetchAll(PDO::FETCH_COLUMN));
            if ($ids !== []) {
                $this->db->prepare('UPDATE email_jobs SET claimed_until = NOW() + INTERVAL ' . self::CLAIM_SECONDS . ' SECOND WHERE id IN (' . implode(',', $ids) . ')')
                    ->execute();
            }
            $this->db->commit();
            return $ids;
        } catch (Throwable $error) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $error;
        }
    }

    /** @param int[] $jobIds */
    private function release(array $jobIds): void
    {
        if ($jobIds === []) return;
        $this->db->prepare("UPDATE email_jobs SET claimed_until = NULL WHERE status = 'queued' AND id IN (" . implode(',', array_map('intval', $jobIds)) . ')')
            ->execute();
    }

    /** Sends one claimed job. Returns what happened: sent, retried, failed or cancelled. */
    private function deliver(int $jobId): ?string
    {
        $start = $this->db->prepare("UPDATE email_jobs SET status = 'sending', sending_started_at = NOW(), attempts = attempts + 1 WHERE id = ? AND status = 'queued'");
        $start->execute([$jobId]);
        if ($start->rowCount() !== 1) return null;
        $statement = $this->db->prepare(
            'SELECT j.id, j.type, j.recipient, j.campaign_id, j.payload_json, j.attempts, m.subject
             FROM email_jobs j JOIN email_messages m ON m.id = j.email_message_id WHERE j.id = ?'
        );
        $statement->execute([$jobId]);
        $job = $statement->fetch();

        try {
            $html = $this->render($job['type'], json_decode((string)$job['payload_json'], true) ?: [], $job['campaign_id'] === null ? null : (int)$job['campaign_id']);
        } catch (Throwable $error) {
            error_log("send-mail: job {$jobId} could not be built: " . $error->getMessage());
            $this->finish($jobId, 'failed', null, 'De e-mail kon niet worden opgebouwd.');
            return 'failed';
        }
        if ($html === null) {
            $this->finish($jobId, 'cancelled', null, 'Niet meer van toepassing.');
            return 'cancelled';
        }

        $result = MailTransport::send((string)$job['recipient'], (string)$job['subject'], $html);
        if ($result['ok']) {
            Mail::captureForTests((string)$job['type'], (string)$job['recipient'], (string)$job['subject'], $html);
            $this->finish($jobId, 'sent', $result['message_id'], null);
            return 'sent';
        }
        if ($result['retry'] && (int)$job['attempts'] < self::MAX_ATTEMPTS) {
            // 1, 2, 4 and 8 minutes: five attempts span about a quarter of an hour.
            $delay = 60 * (2 ** ((int)$job['attempts'] - 1));
            $this->db->prepare("UPDATE email_jobs SET status = 'queued', claimed_until = NULL, sending_started_at = NULL, next_attempt_at = NOW() + INTERVAL ? SECOND, last_error = ? WHERE id = ?")
                ->execute([$delay, substr($result['error'], 0, 255), $jobId]);
            return 'retried';
        }
        $this->finish($jobId, 'failed', null, $result['error']);
        return 'failed';
    }

    /** Stores a final outcome on the job and its message-log row. */
    private function finish(int $jobId, string $status, ?string $providerId, ?string $error, string $from = 'sending'): int
    {
        $this->db->beginTransaction();
        $update = $this->db->prepare(
            'UPDATE email_jobs SET status = ?, provider_message_id = ?, last_error = ?, claimed_until = NULL WHERE id = ? AND status = ?'
        );
        $update->execute([$status, $providerId, $error === null ? null : substr($error, 0, 255), $jobId, $from]);
        $changed = $update->rowCount();
        if ($changed === 1) {
            $this->db->prepare(
                "UPDATE email_messages m JOIN email_jobs j ON j.email_message_id = m.id
                 SET m.status = ?, m.provider_message_id = ?, m.sent_at = IF(? = 'sent', NOW(), m.sent_at) WHERE j.id = ?"
            )->execute([$status, $providerId, $status, $jobId]);
        }
        $this->db->commit();
        return $changed;
    }

    /**
     * Builds the body of a job. Returns null when the email no longer applies.
     *
     * @param array<string, mixed> $payload
     */
    private function render(string $type, array $payload, ?int $campaignId): ?string
    {
        return match ($type) {
            'payment_confirmation' => $this->paymentConfirmation((int)$payload['player_id']),
            'refund_required_notice' => $this->refundRequiredNotice((int)$payload['payment_id']),
            'staff_added_notice' => $this->staffAddedNotice((int)$payload['player_id']),
            'player_access_link' => $this->playerAccessLink((int)$payload['player_id']),
            'waitlist_invitation' => $this->waitlistInvitation((int)$payload['waitlist_entry_id']),
            'staff_invitation' => $this->staffInvitation((int)$payload['invitation_id']),
            'staff_password_reset' => $this->staffPasswordReset((int)$payload['password_reset_id']),
            'staff_password_changed' => $this->staffPasswordChanged((int)$payload['user_id']),
            'broadcast' => $this->broadcast((int)$campaignId, (int)$payload['player_id']),
            'daily_summary' => $this->dailySummary((int)$payload['tournament_id'], (string)$payload['date']),
            default => throw new \InvalidArgumentException("Geen sjabloon voor e-mailtype {$type}"),
        };
    }

    /** @param string[] $statuses */
    private function player(int $playerId, array $statuses): ?array
    {
        $statement = $this->db->prepare(
            'SELECT p.id, p.name, p.registration_status, p.privacy_version, p.terms_version, t.name AS tournament_name
             FROM players p JOIN tournaments t ON t.id = p.tournament_id WHERE p.id = ? LIMIT 1'
        );
        $statement->execute([$playerId]);
        $player = $statement->fetch();
        return $player && in_array($player['registration_status'], $statuses, true) ? $player : null;
    }

    private static function e(mixed $value): string
    {
        return htmlspecialchars((string)$value);
    }

    private function paymentConfirmation(int $playerId): ?string
    {
        $player = $this->player($playerId, ['confirmed']);
        if (!$player) return null;
        $manageUrl = Urls::frontend('/mijn-inschrijving?token=' . Auth::issuePlayerToken($this->db, $playerId));
        return '<h1>Je bent ingeschreven</h1><p>Hallo ' . self::e($player['name']) . ', je betaling is ontvangen en je inschrijving voor ' . self::e($player['tournament_name']) . ' is bevestigd.</p><p><a href="' . self::e($manageUrl) . '">Bekijk of wijzig je inschrijving</a></p><p>Deze persoonlijke link is eenmalig te gebruiken en 30 minuten geldig.</p>';
    }

    private function refundRequiredNotice(int $paymentId): ?string
    {
        $statement = $this->db->prepare(
            'SELECT py.provider_payment_id, p.name, t.name AS tournament_name FROM payments py
             JOIN players p ON p.id = py.player_id JOIN tournaments t ON t.id = p.tournament_id WHERE py.id = ?'
        );
        $statement->execute([$paymentId]);
        $row = $statement->fetch();
        if (!$row) return null;
        return '<h1>Terugbetaling nodig</h1><p>' . self::e($row['name']) . ' heeft voor ' . self::e($row['tournament_name'])
            . ' betaald nadat de reservering was verlopen, terwijl het toernooi vol was. De inschrijving staat op “Terugbetaling nodig” in het deelnemersoverzicht.</p>'
            . '<p>Mollie-betaling: ' . self::e($row['provider_payment_id']) . '</p>';
    }

    /**
     * Tells a player that staff added them: which edition, the privacy statement and terms that
     * apply (links from PRIVACY_URL and TERMS_URL when configured) and a manage link.
     */
    private function staffAddedNotice(int $playerId): ?string
    {
        $player = $this->player($playerId, ['confirmed']);
        if (!$player) return null;
        $link = static function (string $variable, string $label, string $version): string {
            $url = trim((string)getenv($variable));
            $text = self::e("{$label} (versie {$version})");
            return preg_match('#^https?://#i', $url) ? '<a href="' . self::e($url) . '">' . $text . '</a>' : $text;
        };
        $manageUrl = Urls::frontend('/mijn-inschrijving?token=' . Auth::issuePlayerToken($this->db, $playerId));
        return '<h1>Je staat ingeschreven</h1>'
            . '<p>Hallo ' . self::e($player['name']) . ', de organisatie heeft je ingeschreven voor ' . self::e($player['tournament_name']) . '.</p>'
            . '<p>Op je deelname zijn de ' . $link('PRIVACY_URL', 'privacyverklaring', (string)$player['privacy_version'])
            . ' en de ' . $link('TERMS_URL', 'toernooivoorwaarden', (string)$player['terms_version']) . ' van toepassing. Heb je daar vragen over, of wil je niet meedoen? Neem dan contact op met de organisatie.</p>'
            . '<p><a href="' . self::e($manageUrl) . '">Bekijk of wijzig je gegevens</a></p>'
            . '<p>Deze persoonlijke link is eenmalig te gebruiken en 30 minuten geldig. Daarna kun je op de inschrijfpagina een nieuwe link aanvragen.</p>';
    }

    private function playerAccessLink(int $playerId): ?string
    {
        $player = $this->player($playerId, ['payment_pending', 'confirmed']);
        if (!$player) return null;
        $manageUrl = Urls::frontend('/mijn-inschrijving?token=' . Auth::issuePlayerToken($this->db, $playerId));
        return '<h1>Je persoonlijke inschrijflink</h1><p>Hallo ' . self::e($player['name']) . ', via onderstaande knop kun je jouw inschrijving bekijken en wijzigen.</p><p><a href="' . self::e($manageUrl) . '">Beheer mijn inschrijving</a></p><p>Deze link is eenmalig te gebruiken en 30 minuten geldig. Heb je deze e-mail niet aangevraagd, dan kun je hem negeren.</p>';
    }

    /** The invitation keeps the 48 hours set when it was made: they hold a seat, not just a link. */
    private function waitlistInvitation(int $entryId): ?string
    {
        $statement = $this->db->prepare(
            "SELECT w.name, t.name AS tournament_name FROM waitlist_entries w JOIN tournaments t ON t.id = w.tournament_id
             WHERE w.id = ? AND w.status = 'invited' AND w.invitation_expires_at > NOW()"
        );
        $statement->execute([$entryId]);
        $entry = $statement->fetch();
        if (!$entry) return null;
        $token = bin2hex(random_bytes(32));
        $this->db->prepare("UPDATE waitlist_entries SET invitation_token_hash = ? WHERE id = ? AND status = 'invited'")
            ->execute([hash('sha256', $token), $entryId]);
        $inviteUrl = Urls::frontend('/inschrijven?uitnodiging=' . $token);
        return '<h1>Je kunt je inschrijven</h1><p>Hallo ' . self::e($entry['name']) . ', er is een plek vrijgekomen voor ' . self::e($entry['tournament_name']) . '.</p><p><a href="' . self::e($inviteUrl) . '">Schrijf je binnen 48 uur in</a></p>';
    }

    /** The 24 hours start when the invitation is sent. */
    private function staffInvitation(int $invitationId): ?string
    {
        $statement = $this->db->prepare(
            'SELECT si.name, si.role FROM staff_invitations si
             WHERE si.id = ? AND si.accepted_at IS NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.email = si.email)'
        );
        $statement->execute([$invitationId]);
        $invitation = $statement->fetch();
        if (!$invitation) return null;
        $token = bin2hex(random_bytes(32));
        $this->db->prepare('UPDATE staff_invitations SET token_hash = ?, expires_at = NOW() + INTERVAL 24 HOUR WHERE id = ? AND accepted_at IS NULL')
            ->execute([hash('sha256', $token), $invitationId]);
        $acceptUrl = Urls::frontend('/beheer/uitnodiging?token=' . $token);
        return '<h1>Je bent uitgenodigd</h1><p>Hallo ' . self::e($invitation['name']) . ', maak je ' . ($invitation['role'] === 'administrator' ? 'Administrator' : 'Host') . '-account aan via <a href="' . self::e($acceptUrl) . '">deze veilige link</a>. De link is 24 uur geldig.</p>';
    }

    /** The 30 minutes start when the email is sent. */
    private function staffPasswordReset(int $resetId): ?string
    {
        $statement = $this->db->prepare(
            'SELECT u.name FROM staff_password_resets spr JOIN users u ON u.id = spr.user_id
             WHERE spr.id = ? AND spr.used_at IS NULL AND u.is_active = 1'
        );
        $statement->execute([$resetId]);
        $account = $statement->fetch();
        if (!$account) return null;
        $token = bin2hex(random_bytes(32));
        $this->db->prepare('UPDATE staff_password_resets SET token_hash = ?, expires_at = NOW() + INTERVAL 30 MINUTE WHERE id = ? AND used_at IS NULL')
            ->execute([hash('sha256', $token), $resetId]);
        $resetUrl = Urls::frontend('/beheer/wachtwoord-herstellen?token=' . $token);
        return '<h1>Nieuw wachtwoord instellen</h1><p>Hallo ' . self::e($account['name']) . ', er is gevraagd om het wachtwoord van je Matchpoint-account te herstellen.</p><p><a href="' . self::e($resetUrl) . '">Stel een nieuw wachtwoord in</a></p><p>Deze eenmalige link is 30 minuten geldig. Heb je dit niet aangevraagd? Dan hoef je niets te doen.</p>';
    }

    private function staffPasswordChanged(int $userId): ?string
    {
        $statement = $this->db->prepare('SELECT name FROM users WHERE id = ?');
        $statement->execute([$userId]);
        $name = $statement->fetchColumn();
        if ($name === false) return null;
        return '<h1>Wachtwoord gewijzigd</h1><p>Hallo ' . self::e($name) . ', het wachtwoord van je Matchpoint-account is zojuist gewijzigd en je bent op alle apparaten uitgelogd.</p><p>Heb je dit niet zelf gedaan? Neem dan direct contact op met een Administrator van het toernooi.</p>';
    }

    /** A player who is no longer active when their turn comes is skipped. */
    private function broadcast(int $campaignId, int $playerId): ?string
    {
        $statement = $this->db->prepare(
            "SELECT c.body, p.name, t.name AS tournament_name FROM email_campaigns c
             JOIN players p ON p.id = ? AND p.tournament_id = c.tournament_id
             JOIN tournaments t ON t.id = c.tournament_id
             WHERE c.id = ? AND p.registration_status IN ('confirmed', 'payment_pending')"
        );
        $statement->execute([$playerId, $campaignId]);
        $row = $statement->fetch();
        if (!$row) return null;
        $personalized = nl2br(self::e(str_replace(['{naam}', '{toernooi}'], [(string)$row['name'], (string)$row['tournament_name']], (string)$row['body'])));
        return '<div style="line-height:1.65">' . $personalized . '</div>';
    }

    /** Counts only: no names or addresses. */
    private function dailySummary(int $tournamentId, string $date): ?string
    {
        $statement = $this->db->prepare('SELECT name, timezone FROM tournaments WHERE id = ?');
        $statement->execute([$tournamentId]);
        $edition = $statement->fetch();
        if (!$edition) return null;
        $zone = new DateTimeZone((string)$edition['timezone']);
        $utc = new DateTimeZone('UTC');
        $from = (new DateTimeImmutable("{$date} 00:00:00", $zone))->setTimezone($utc);
        $range = [$from->format('Y-m-d H:i:s'), $from->modify('+1 day')->format('Y-m-d H:i:s')];
        $count = function (string $sql) use ($tournamentId, $range): int {
            $query = $this->db->prepare($sql);
            $query->execute([$tournamentId, ...$range]);
            return (int)$query->fetchColumn();
        };
        $rows = [
            'Nieuwe inschrijvingen' => $count('SELECT COUNT(*) FROM players WHERE tournament_id = ? AND created_at >= ? AND created_at < ?'),
            'Betalingen ontvangen' => $count('SELECT COUNT(*) FROM payments py JOIN players p ON p.id = py.player_id WHERE p.tournament_id = ? AND py.paid_at >= ? AND py.paid_at < ?'),
            'Annuleringen' => $count("SELECT COUNT(*) FROM players WHERE tournament_id = ? AND registration_status IN ('cancelled', 'refunded') AND updated_at >= ? AND updated_at < ?"),
            'Aanmeldingen wachtlijst' => $count('SELECT COUNT(*) FROM waitlist_entries WHERE tournament_id = ? AND created_at >= ? AND created_at < ?'),
            'Mislukte e-mails' => $count("SELECT COUNT(*) FROM email_jobs j JOIN email_messages m ON m.id = j.email_message_id WHERE m.tournament_id = ? AND j.status = 'failed' AND j.updated_at >= ? AND j.updated_at < ?"),
        ];
        $lines = '';
        foreach ($rows as $label => $value) {
            $lines .= '<tr><td style="padding:6px 16px 6px 0">' . self::e($label) . '</td><td style="padding:6px 0;font-weight:700">' . $value . '</td></tr>';
        }
        return '<h1>Dagoverzicht</h1><p>' . self::e($edition['name']) . ', ' . self::e((new DateTimeImmutable($date))->format('d-m-Y')) . '.</p><table>' . $lines . '</table>';
    }
}
