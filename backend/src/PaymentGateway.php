<?php

declare(strict_types=1);

namespace Matchpoint;

use Mollie\Api\MollieApiClient;
use RuntimeException;

final class PaymentGateway
{
    /**
     * Creates a Mollie payment. The idempotency key makes a retry with the same key return the
     * same payment instead of a second one (Mollie keeps keys for one hour).
     */
    public static function create(array $parameters, string $idempotencyKey): object
    {
        return RequestLog::measure('mollie', static fn() => self::createPayment($parameters, $idempotencyKey));
    }

    public static function get(string $paymentId): object
    {
        return RequestLog::measure('mollie', static fn() => self::getPayment($paymentId));
    }

    private static function createPayment(array $parameters, string $idempotencyKey): object
    {
        if (self::usesFake()) {
            $control = self::fakeControl();
            self::fakeLog('create', ['parameters' => $parameters, 'idempotency_key' => $idempotencyKey]);
            if (!empty($control['fail_create'])) throw new RuntimeException('Fake Mollie: aanmaken mislukt.');
            // Same key, same payment: mirrors Mollie's idempotency.
            $id = 'tr_test_' . substr(hash('sha256', $idempotencyKey), 0, 16);
            return new FakePayment($id, 'open', (string)($parameters['redirectUrl'] ?? ''));
        }

        $client = self::client();
        $client->setIdempotencyKey($idempotencyKey);
        return $client->payments->create($parameters);
    }

    private static function getPayment(string $paymentId): object
    {
        if (self::usesFake()) {
            self::fakeLog('get', ['id' => $paymentId]);
            $control = self::fakeControl();
            $status = trim((string)($control['statuses'][$paymentId] ?? $control['get_status'] ?? getenv('MOLLIE_FAKE_GET_STATUS') ?: 'paid'));
            if (!in_array($status, ['open', 'pending', 'paid', 'failed', 'canceled', 'expired'], true)) {
                throw new RuntimeException('Ongeldige fake-betaalstatus voor de integratietests.');
            }
            return new FakePayment($paymentId, $status);
        }

        return self::client()->payments->get($paymentId);
    }

    /** Test-only: per-test behaviour of the fake provider, read from MOLLIE_FAKE_CONTROL_PATH. */
    private static function fakeControl(): array
    {
        $path = (string)getenv('MOLLIE_FAKE_CONTROL_PATH');
        if ($path === '' || !is_file($path)) return [];
        $decoded = json_decode((string)file_get_contents($path), true);
        return is_array($decoded) ? $decoded : [];
    }

    /** Test-only: every fake call is appended to MOLLIE_FAKE_LOG_PATH so tests can count them. */
    private static function fakeLog(string $operation, array $details): void
    {
        $path = (string)getenv('MOLLIE_FAKE_LOG_PATH');
        if ($path === '') return;
        file_put_contents($path, json_encode(['operation' => $operation] + $details, JSON_UNESCAPED_SLASHES) . "\n", FILE_APPEND | LOCK_EX);
    }

    private static function usesFake(): bool
    {
        $enabled = strtolower(trim((string)getenv('MOLLIE_FAKE'))) === 'true';
        if ($enabled && getenv('APP_ENV') !== 'testing') {
            throw new RuntimeException('De fake betaalprovider mag alleen in de testomgeving worden gebruikt.');
        }
        return $enabled;
    }

    private static function client(): MollieApiClient
    {
        $client = new MollieApiClient();
        $client->setApiKey(getenv('MOLLIE_API_KEY') ?: '');
        return $client;
    }
}

final class FakePayment
{
    public function __construct(
        public readonly string $id,
        public readonly string $status,
        private readonly string $redirectUrl = ''
    ) {}

    public function isPaid(): bool
    {
        return $this->status === 'paid';
    }

    public function getCheckoutUrl(): string
    {
        $query = http_build_query(['payment_id' => $this->id, 'redirect_url' => $this->redirectUrl]);
        return 'https://payments.test/checkout?' . $query;
    }
}
