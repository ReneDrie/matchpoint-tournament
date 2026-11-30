#!/usr/bin/env bash
# Builds release/ in the folder layout that is uploaded to TransIP:
#
#   release/public_html<base>/        static frontend + .htaccess
#   release/public_html<base>/api/    contents of backend/public (the only exposed PHP)
#   release/matchpoint/               application root: src, vendor, bin, database, bootstrap.php
#
# Usage:
#   NEXT_PUBLIC_API_URL=https://example.nl/tournament npm run release
#
# NEXT_PUBLIC_API_URL is the URL in front of /api, so the frontend calls <url>/api/...
set -euo pipefail
cd "$(dirname "$0")/.."

: "${NEXT_PUBLIC_API_URL:?Zet NEXT_PUBLIC_API_URL, bijvoorbeeld https://voorbeeld.nl/tournament}"
export NEXT_PUBLIC_BASE_PATH="${NEXT_PUBLIC_BASE_PATH-/tournament}"
export NEXT_PUBLIC_SHOW_ADMIN_SHORTCUT="${NEXT_PUBLIC_SHOW_ADMIN_SHORTCUT:-false}"

echo "→ Frontend bouwen voor ${NEXT_PUBLIC_API_URL} onder '${NEXT_PUBLIC_BASE_PATH}'"
npm run build

echo "→ PHP-afhankelijkheden installeren (composer.lock)"
if command -v composer >/dev/null 2>&1; then
  (cd backend && composer install --no-dev --no-interaction --prefer-dist --optimize-autoloader)
else
  docker run --rm -v "$PWD/backend:/app" -w /app composer:2 install --no-dev --no-interaction --prefer-dist --optimize-autoloader
fi

web="release/public_html${NEXT_PUBLIC_BASE_PATH}"
app="release/matchpoint"
rm -rf release
mkdir -p "$web/api/uploads/sponsors" "$web/api/uploads/presentation" "$app"

cp -R out/. "$web/"
cp backend/public/index.php backend/public/.htaccess backend/public/.user.ini backend/public/app-root.example.php "$web/api/"
cp backend/public/uploads/.htaccess "$web/api/uploads/"
cp -R backend/src backend/vendor backend/bin backend/database "$app/"
cp backend/bootstrap.php backend/composer.json backend/composer.lock backend/.env.example "$app/"

cat <<MSG

Klaar: release/
  ${web}/       → public_html${NEXT_PUBLIC_BASE_PATH}/ (bestaande bestanden in api/uploads/ op de server NIET overschrijven; api/uploads/.htaccess wel)
  ${app}/   → buiten public_html, bijvoorbeeld ~/matchpoint/

Op de server (eenmalig): .env.example → .env invullen, en api/app-root.example.php → api/app-root.php
met het pad naar de applicatiemap. Daarna: php bin/migrate.php
Zie docs/DEPLOYMENT_TRANSIP.md.
MSG
