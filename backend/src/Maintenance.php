<?php

declare(strict_types=1);

namespace Matchpoint;

use PDO;
use Throwable;

/**
 * The steps of bin/maintenance.php. Each step is idempotent, works at any interval, and returns
 * counts only (never names or email addresses), so its result can go to the audit and cron logs.
 */
final class Maintenance
{
    /** At most this many payments are checked with Mollie per run. */
    public const PAYMENT_BATCH = 50;
    /** Uploads younger than this are never removed, so an upload in progress is safe. */
    public const UPLOAD_GRACE_SECONDS = 86400;

    public function __construct(private PDO $db, private bool $dryRun = false)
    {
    }

    /**
     * Re-checks payments that have been open for more than 10 minutes with Mollie and applies the
     * same rules as the webhook (confirm with one email, refund needed, or expired). The longest
     * unchecked payments go first, so one payment that stays open cannot block the rest.
     *
     * Refunds are re-checked here too once `mollie-refunds` stores them.
     *
     * @return array<string, int>
     */
    public function payments(): array
    {
        $candidates = $this->db->query(
            "SELECT py.id, py.provider_payment_id FROM payments py
             WHERE py.status IN ('open', 'pending', 'authorized') AND py.provider_payment_id IS NOT NULL
               AND py.created_at < NOW() - INTERVAL 10 MINUTE
             ORDER BY COALESCE(py.last_checked_at, py.created_at), py.id
             LIMIT " . self::PAYMENT_BATCH
        )->fetchAll();
        $counts = ['checked' => 0, 'confirmed' => 0, 'refund_required' => 0, 'expired' => 0, 'errors' => 0];
        if ($this->dryRun) {
            $counts['checked'] = count($candidates);
            return $counts;
        }
        foreach ($candidates as $candidate) {
            $counts['checked']++;
            try {
                $payment = PaymentGateway::get((string)$candidate['provider_payment_id']);
                $outcome = reconcileMolliePayment($this->db, $payment, (int)$candidate['id']);
                if ($outcome !== null) $counts[$outcome]++;
            } catch (Throwable $error) {
                if ($this->db->inTransaction()) $this->db->rollBack();
                $counts['errors']++;
                error_log('maintenance: payment ' . (int)$candidate['id'] . ' not checked: ' . $error->getMessage());
            }
        }
        return $counts;
    }

    /**
     * Closes registrations whose reservation lapsed without ever reaching Mollie: the request died
     * between reserving the seat and creating the payment, so no checkout was ever shown and no
     * payment can follow. Registrations with a Mollie payment are left to `payments()`.
     *
     * @return array<string, int>
     */
    public function reservations(): array
    {
        $stalled = $this->db->query(
            "SELECT p.id AS player_id, p.tournament_id FROM players p
             WHERE p.registration_status = 'payment_pending'
               AND (p.payment_reservation_expires_at IS NULL OR p.payment_reservation_expires_at <= NOW())
               AND NOT EXISTS (SELECT 1 FROM payments py WHERE py.player_id = p.id AND py.provider_payment_id IS NOT NULL)"
        )->fetchAll();
        if ($this->dryRun) return ['expired' => count($stalled)];
        $expired = 0;
        foreach ($stalled as $row) {
            $this->db->beginTransaction();
            $update = $this->db->prepare(
                "UPDATE players SET registration_status = 'expired', payment_reservation_expires_at = NULL
                 WHERE id = ? AND registration_status = 'payment_pending'
                   AND (payment_reservation_expires_at IS NULL OR payment_reservation_expires_at <= NOW())"
            );
            $update->execute([(int)$row['player_id']]);
            if ($update->rowCount() === 1) {
                $this->db->prepare("UPDATE payments SET status = 'failed' WHERE player_id = ? AND provider_payment_id IS NULL AND status = 'creating'")
                    ->execute([(int)$row['player_id']]);
                Audit::record($this->db, 'registration.expired', 'player', (int)$row['player_id'], null, (int)$row['tournament_id'], ['payment_status' => 'never_created']);
                $expired++;
            }
            $this->db->commit();
        }
        return ['expired' => $expired];
    }

    /**
     * Marks waitlist invitations whose 48 hours have passed as expired and forgets their link.
     * Their held seat is already free once the time has passed; this stores that state.
     *
     * @return array<string, int>
     */
    public function waitlist(): array
    {
        $where = "status = 'invited' AND invitation_expires_at <= NOW()";
        if ($this->dryRun) {
            return ['expired' => (int)$this->db->query("SELECT COUNT(*) FROM waitlist_entries WHERE {$where}")->fetchColumn()];
        }
        $rows = $this->db->query("SELECT id, tournament_id FROM waitlist_entries WHERE {$where}")->fetchAll();
        $expired = 0;
        foreach ($rows as $row) {
            $update = $this->db->prepare("UPDATE waitlist_entries SET status = 'expired', invitation_token_hash = NULL WHERE id = ? AND {$where}");
            $update->execute([(int)$row['id']]);
            if ($update->rowCount() === 1) {
                Audit::record($this->db, 'waitlist.invitation_expired', 'waitlist_entry', (int)$row['id'], null, (int)$row['tournament_id']);
                $expired++;
            }
        }
        return ['expired' => $expired];
    }

    /**
     * Removes files in uploads/sponsors and uploads/presentation that no sponsor or slide refers
     * to and that are older than 24 hours. Hidden files (such as .htaccess) are never touched.
     *
     * @return array<string, int|string[]>
     */
    public function uploads(string $uploadsDirectory): array
    {
        $referenced = [];
        $paths = $this->db->query(
            'SELECT logo_path FROM sponsors WHERE logo_path IS NOT NULL
             UNION SELECT image_path FROM presentation_slides WHERE image_path IS NOT NULL'
        )->fetchAll(PDO::FETCH_COLUMN);
        foreach ($paths as $path) $referenced[ltrim(preg_replace('#^/?uploads/#', '', (string)$path) ?? '', '/')] = true;

        $removed = 0;
        $kept = 0;
        $candidates = [];
        $cutoff = time() - self::UPLOAD_GRACE_SECONDS;
        foreach (['sponsors', 'presentation'] as $folder) {
            $directory = rtrim($uploadsDirectory, '/') . '/' . $folder;
            if (!is_dir($directory)) continue;
            foreach (scandir($directory) ?: [] as $name) {
                $file = $directory . '/' . $name;
                if (str_starts_with($name, '.') || !is_file($file)) continue;
                if (isset($referenced["{$folder}/{$name}"]) || filemtime($file) > $cutoff) {
                    $kept++;
                    continue;
                }
                $candidates[] = "{$folder}/{$name}";
                if (!$this->dryRun && @unlink($file)) $removed++;
            }
        }
        return ['removed' => $this->dryRun ? 0 : $removed, 'unreferenced' => count($candidates), 'kept' => $kept];
    }
}
