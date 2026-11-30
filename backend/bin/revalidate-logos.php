<?php

declare(strict_types=1);

// Re-checks sponsor logos uploaded before the SVG allowlist existed. Lists every file the
// sanitiser would refuse now; changes nothing. Exit code 1 when one or more files are unsafe.
//
//   php bin/revalidate-logos.php [map met logo's]
//
// Standaard: public/uploads/sponsors naast deze map (Docker). Op TransIP geef je het pad naar
// public_html/tournament/api/uploads/sponsors mee.

use Matchpoint\SvgSanitizer;

require dirname(__DIR__) . '/vendor/autoload.php';

$directory = rtrim($argv[1] ?? dirname(__DIR__) . '/public/uploads/sponsors', '/');
if (!is_dir($directory)) {
    fwrite(STDERR, "Map niet gevonden: {$directory}\n");
    exit(2);
}

$files = glob($directory . '/*.svg') ?: [];
$unsafe = 0;
foreach ($files as $file) {
    try {
        SvgSanitizer::sanitize((string)file_get_contents($file));
    } catch (InvalidArgumentException $refused) {
        $unsafe++;
        echo 'ONVEILIG  ' . basename($file) . '  ' . $refused->getMessage() . "\n";
    }
}

echo count($files) . " logo's gecontroleerd, {$unsafe} onveilig.\n";
if ($unsafe > 0) {
    echo "Vervang deze logo's via Sponsors in het beheer, of verwijder de bestanden.\n";
    exit(1);
}
