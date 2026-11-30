<?php

declare(strict_types=1);

// Unit tests for the small backend helpers that need no database.
foreach (['Env', 'Urls', 'Migrations', 'Http', 'Auth', 'Csv', 'SvgSanitizer', 'RequestLog'] as $class) require dirname(__DIR__) . "/backend/src/{$class}.php";

use Matchpoint\Auth;
use Matchpoint\Csv;
use Matchpoint\Env;
use Matchpoint\Http;
use Matchpoint\Migrations;
use Matchpoint\RequestLog;
use Matchpoint\SvgSanitizer;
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

// ---------- staff security ----------

// SVG logos: an allowlist, whatever the namespace prefix or encoding.
$svgRefused = static function (string $svg, string $label) use (&$failures): void {
    try {
        SvgSanitizer::sanitize($svg);
        $failures[] = "SVG geweigerd verwacht: {$label}";
    } catch (InvalidArgumentException) {
    }
};
$ns = 'xmlns="http://www.w3.org/2000/svg"';
$svgRefused("<svg {$ns}><script>alert(1)</script></svg>", 'script');
$svgRefused("<svg {$ns} xmlns:svg=\"http://www.w3.org/2000/svg\"><svg:script>alert(1)</svg:script></svg>", 'namespaced script');
$svgRefused("<svg:svg xmlns:svg=\"http://www.w3.org/2000/svg\"><svg:script>alert(1)</svg:script></svg:svg>", 'prefixed root with script');
$svgRefused("<svg {$ns} xmlns:xlink=\"http://www.w3.org/1999/xlink\"><a href=\"javascript&#58;alert(1)\"><rect width=\"1\" height=\"1\"/></a></svg>", 'entity-encoded javascript on <a>');
$svgRefused("<svg {$ns}><use href=\"javascript&#58;alert(1)\"/></svg>", 'entity-encoded javascript href');
$svgRefused("<svg {$ns}><use href=\"&amp;#106;avascript:alert(1)\"/></svg>", 'double-encoded javascript href');
$svgRefused("<svg {$ns}><rect fill=\"java&#x09;script:alert(1)\"/></svg>", 'javascript with a tab');
$svgRefused("<svg {$ns}><style>@import url(https://evil.example/x.css);</style></svg>", '@import');
$svgRefused("<svg {$ns}><style>@\\69mport 'x.css';</style></svg>", 'escaped @import');
$svgRefused("<svg {$ns}><rect style=\"fill:url(https://evil.example/a.svg#g)\"/></svg>", 'external url() in style');
$svgRefused("<svg {$ns}><rect onload=\"alert(1)\"/></svg>", 'event handler');
$svgRefused("<svg {$ns}><foreignObject><div xmlns=\"http://www.w3.org/1999/xhtml\">x</div></foreignObject></svg>", 'foreignObject');
$svgRefused("<?xml version=\"1.0\"?><!DOCTYPE svg [<!ENTITY x \"y\">]><svg {$ns}>&x;</svg>", 'DTD with entity');
$svgRefused("<?xml-stylesheet href=\"https://evil.example/x.css\"?><svg {$ns}/>", 'xml-stylesheet');
$svgRefused("<svg {$ns} xmlns:xlink=\"http://www.w3.org/1999/xlink\"><image xlink:href=\"https://evil.example/t.png\"/></svg>", 'external image');
$svgRefused("<svg {$ns}><image href=\"data:image/svg+xml;base64,PHN2Zz4=\"/></svg>", 'embedded SVG image');
$svgRefused("<html><svg {$ns}/></html>", 'not an SVG root');
$svgRefused('<svg><rect/></svg>', 'SVG without namespace');

$logo = <<<SVG
<?xml version="1.0" encoding="UTF-8"?>
<!-- Generator: Illustrator -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 120 40" data-name="Laag 1" inkscape:version="1.3">
  <metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>
  <defs>
    <linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#0a5"/><stop offset="1" stop-color="#05a"/></linearGradient>
    <style>.mark{fill:url(#g)}</style>
  </defs>
  <g transform="translate(2 2)"><rect class="mark" width="36" height="36" rx="6"/><use xlink:href="#g"/></g>
  <text x="44" y="26" font-family="Arial" font-size="18" style="fill:#222">Sponsor</text>
  <image width="4" height="4" href="data:image/png;base64,iVBORw0KGgo="/>
</svg>
SVG;
try {
    $clean = SvgSanitizer::sanitize($logo);
    $same(true, str_contains($clean, '<linearGradient id="g"'), 'logo keeps its gradient');
    $same(true, str_contains($clean, 'url(#g)'), 'logo keeps local url()');
    $same(false, str_contains($clean, 'data-name'), 'unknown attribute dropped');
    $same(false, str_contains($clean, 'metadata'), 'metadata dropped');
    $same(false, str_contains($clean, 'inkscape:version'), 'editor attribute dropped');
    $same(false, str_contains($clean, 'Generator'), 'comment dropped');
    SvgSanitizer::sanitize($clean);
} catch (InvalidArgumentException $error) {
    $failures[] = 'Geldig logo geweigerd: ' . $error->getMessage();
}

// CSV cells that a spreadsheet would read as a formula get a quote in front.
$same("'=HYPERLINK(\"http://x\",\"y\")", Csv::safeCell('=HYPERLINK("http://x","y")'), 'CSV formula');
foreach (['+31612345678', '-1', '@SUM(A1)', "\tx", "\rx"] as $cell) $same("'" . $cell, Csv::safeCell($cell), 'CSV ' . json_encode($cell));
$same('Jan de Vries', Csv::safeCell('Jan de Vries'), 'CSV plain text');
$same(7, Csv::safeCell(7), 'CSV number');
$same(null, Csv::safeCell(null), 'CSV null');

// The session cookie is Secure outside local and testing.
foreach (['production' => true, 'staging' => true, 'acceptance' => true, 'local' => false, 'testing' => false] as $env => $secure) {
    putenv("APP_ENV={$env}");
    $same($secure, Auth::cookieOptions(0)['secure'], "Secure cookie in {$env}");
}
putenv('APP_ENV');
$same(true, Auth::cookieOptions(0)['secure'], 'Secure cookie without APP_ENV');

// A forwarding header only counts when the connection comes from a trusted proxy.
$_SERVER['REMOTE_ADDR'] = '203.0.113.9';
$_SERVER['HTTP_X_FORWARDED_FOR'] = '198.51.100.1';
putenv('TRUSTED_PROXIES');
$same('203.0.113.9', Http::ip(), 'spoofed X-Forwarded-For ignored');
putenv('TRUSTED_PROXIES=10.0.0.2');
$same('203.0.113.9', Http::ip(), 'X-Forwarded-For from an untrusted address ignored');
$_SERVER['REMOTE_ADDR'] = '10.0.0.2';
$_SERVER['HTTP_X_FORWARDED_FOR'] = '1.2.3.4, 198.51.100.1, 10.0.0.2';
$same('198.51.100.1', Http::ip(), 'right-most untrusted address behind a trusted proxy');
$_SERVER['HTTP_X_FORWARDED_FOR'] = 'not-an-ip';
$same('10.0.0.2', Http::ip(), 'garbage X-Forwarded-For falls back to the proxy');
putenv('TRUSTED_PROXIES');
unset($_SERVER['REMOTE_ADDR'], $_SERVER['HTTP_X_FORWARDED_FOR']);

// Request log routes are patterns: numbers become {id}, anything unexpected becomes {x}.
$same('/api/admin/players/{id}/check-in', RequestLog::route('/api/admin/players/12/check-in'), 'route with id');
$same('/api/players/{x}', RequestLog::route('/api/players/someone@example.nl'), 'route with an email');
$same('/api/{x}/{x}', RequestLog::route('/api/%3Cscript%3E/' . str_repeat('a', 60)), 'odd and long segments');
$same('/api/public/tournament-page', RequestLog::route('/api/public/tournament-page'), 'plain route');

if ($failures) {
    fwrite(STDERR, implode("\n", $failures) . "\n");
    exit(1);
}
echo "backend unit tests ok\n";
