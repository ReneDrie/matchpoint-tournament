<?php

declare(strict_types=1);

// Shared start-up for the web front controller and the CLI scripts in bin/.
// This file lives in the application root, which on production is outside the web root.

use Matchpoint\Env;

require __DIR__ . '/vendor/autoload.php';

Env::load(__DIR__ . '/.env');

// Shared registration, payment and mail functions (API and CLI).
require_once __DIR__ . '/src/functions.php';

// Every stored and compared timestamp is UTC, in PHP and in MySQL (see Database::connect).
// Tournament-local time is only used for display and for the age and deadline rules.
date_default_timezone_set('UTC');

// Errors go to the server log, never into a response.
ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

return __DIR__;
