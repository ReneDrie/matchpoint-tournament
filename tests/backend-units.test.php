<?php

declare(strict_types=1);

// Unit tests for the small backend helpers that need no database.
foreach (['Env', 'Urls', 'Migrations'] as $class) require dirname(__DIR__) . "/backend/src/{$class}.php";

use Matchpoint\Env;
use Matchpoint\Migrations;
use Matchpoint\Urls;

$failures = [];
$same = static function (mixed $expected, mixed $actual, string $label) use (&$failures): void {
    if ($expected !== $actual) $failures[] = "{$label}: verwacht " . var_export($expected, true) . ', kreeg ' . var_export($actual, true);
};
$setEnv = static function (array $values): void {
    foreach (['PUBLIC_APP_URL', 'API_BASE_URL', 'UPLOADS_BASE_URL', 'FRONTEND_URL', 'APP_URL', 'APP_BASE_PATH', 'NEXT_PUBLIC_BASE_PATH'] as $name) putenv($name);
    foreach ($values as $name => $value) putenv("{$name}={$value}");
};

// TransIP layout: three explicit locations.
$setEnv(['PUBLIC_APP_URL' => 'https://example.nl/tournament/', 'API_BASE_URL' => 'https://example.nl/tournament/api', 'UPLOADS_BASE_URL' => 'https://example.nl/tournament/api/uploads', 'APP_BASE_PATH' => '/tournament']);
$same('https://example.nl/tournament/mijn-inschrijving?token=abc', Urls::frontend('/mijn-inschrijving?token=abc'), 'frontend link');
$same('https://example.nl', Urls::frontendOrigin(), 'CORS origin');
$same('https://example.nl/tournament/api/payments/mollie-webhook', Urls::api('/payments/mollie-webhook'), 'webhook URL');
$same('https://example.nl/tournament/api/uploads/sponsors/logo.png', Urls::upload('/uploads/sponsors/logo.png'), 'upload URL');
$same('https://cdn.example.nl/x.png', Urls::upload('https://cdn.example.nl/x.png'), 'absolute upload URL');
$same(null, Urls::upload(null), 'empty upload');

// Local Docker: only the older variables.
$setEnv(['FRONTEND_URL' => 'http://localhost:3000', 'APP_URL' => 'http://localhost:8080', 'APP_BASE_PATH' => '']);
$same('http://localhost:3000/inschrijven/bevestiging?token=t', Urls::frontend('/inschrijven/bevestiging?token=t'), 'local frontend link');
$same('http://localhost:3000', Urls::frontendOrigin(), 'local CORS origin');
$same('http://localhost:8080/api/payments/mollie-webhook', Urls::api('/payments/mollie-webhook'), 'local webhook URL');
$same('http://localhost:8080/uploads/presentation/a.jpg', Urls::upload('/uploads/presentation/a.jpg'), 'local upload URL');

// Older variables with a base path (the case that used to produce a wrong webhook URL).
$setEnv(['FRONTEND_URL' => 'https://example.nl', 'APP_URL' => 'https://example.nl', 'APP_BASE_PATH' => '/tournament']);
$same('https://example.nl/tournament/beheer/uitnodiging?token=t', Urls::frontend('/beheer/uitnodiging?token=t'), 'fallback frontend link');
$same('https://example.nl/tournament/api/payments/mollie-webhook', Urls::api('/payments/mollie-webhook'), 'fallback webhook URL');

// .env loader: real environment wins, quotes and comments are handled.
$file = tempnam(sys_get_temp_dir(), 'env');
file_put_contents($file, "# comment\nMPT_TEST_PLAIN=value # trailing\nMPT_TEST_QUOTED=\"Matchpoint Tournament\"\nMPT_TEST_EXISTING=from-file\nnot valid\nMPT_TEST_EMPTY=\n");
putenv('MPT_TEST_EXISTING=from-environment');
Env::load($file);
unlink($file);
$same('value', getenv('MPT_TEST_PLAIN'), '.env plain value');
$same('Matchpoint Tournament', getenv('MPT_TEST_QUOTED'), '.env quoted value');
$same('from-environment', getenv('MPT_TEST_EXISTING'), '.env does not override the environment');
$same('', getenv('MPT_TEST_EMPTY'), '.env empty value');
Env::load('/does/not/exist/.env');

// SQL splitter used by the migration runner.
$same(
    ["INSERT INTO a VALUES ('x;y', \"it''s\")", 'SELECT 1'],
    Migrations::statements("INSERT INTO a VALUES ('x;y', \"it''s\"); -- note;\nSELECT 1 /* ; */;\n"),
    'statement splitter'
);

// schema.sql must record every migration, so a database created from it has nothing pending.
$versions = array_map(static fn(string $file): string => basename($file, '.sql'), glob(dirname(__DIR__) . '/backend/database/migrations/[0-9][0-9][0-9]_*.sql'));
$schema = file_get_contents(dirname(__DIR__) . '/backend/database/schema.sql');
foreach ($versions as $version) {
    if (!str_contains($schema, "('{$version}')")) $failures[] = "schema.sql registreert migratie {$version} niet in schema_migrations.";
}

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "backend unit tests ok\n";
