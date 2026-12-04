#!/usr/bin/env bash
# Restore drill: back up a running Matchpoint stack (database + uploads) with bin/backup.sh,
# restore it into a fresh, empty MySQL with bin/restore.sh, and compare both sides.
#
#   deploy/rehearsal/backup-restore-drill.sh
#
# Uses its own Docker project (matchpoint-drill) and removes it afterwards. Run it before every
# event, and run the same two scripts once on TransIP staging (docs/STAGING_CHECKLIST.md).
set -euo pipefail
cd "$(dirname "$0")/../.."

project=matchpoint-drill
compose() { docker compose -p "$project" -f docker-compose.integration.yml "$@"; }
work="$(mktemp -d)"
cleanup() {
  docker rm -f "$project-restore-db" >/dev/null 2>&1 || true
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

echo "1. Bronomgeving starten en vullen"
compose up --build -d >/dev/null
for _ in $(seq 1 90); do curl -sf http://127.0.0.1:18080/api/health >/dev/null && break; sleep 1; done
compose exec -T api-test php bin/create-admin.php drill-admin@matchpoint.test "Drill Admin" DrillAdmin2027!Secure >/dev/null
compose exec -T database-test mysql -umatchpoint_test -pmatchpoint_test matchpoint_test -e "
  INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
  VALUES (1, 'Drill Speler', 'drill-speler@matchpoint.test', '+31600000000', '1990-01-01', NOW(), 'x', 'confirmed', 'v', NOW(), 'v', NOW());
  INSERT INTO presentation_slides (tournament_id, type, title, image_path, duration_seconds, sort_order, is_active)
  VALUES (1, 'image', 'Drill foto', '/uploads/presentation/drill.jpg', 10, 1, 1);" 2>/dev/null
mkdir -p "$work/uploads/presentation" "$work/uploads/sponsors"
head -c 300000 /dev/urandom > "$work/uploads/presentation/drill.jpg"
printf '<svg xmlns="http://www.w3.org/2000/svg"/>' > "$work/uploads/sponsors/drill.svg"
cp backend/public/uploads/.htaccess "$work/uploads/.htaccess"

network="${project}_default"
run_mysql_image() { # runs a command in a MySQL client container on the drill network
  # As the current user: the scripts write with umask 077, so files made by root could not be
  # read back (or cleaned up) by this script on Linux.
  docker run --rm --network "$network" --user "$(id -u):$(id -g)" \
    -v "$PWD/backend:/app:ro" -v "$work:/work" -e DB_PORT=3306 "$@"
}

echo "2. Backup maken met bin/backup.sh"
run_mysql_image -e DB_HOST=database-test -e DB_DATABASE=matchpoint_test -e DB_USERNAME=matchpoint_test -e DB_PASSWORD=matchpoint_test \
  -e HOME=/work mysql:8.4 bash /app/bin/backup.sh --uploads /work/uploads --target /work/backups
set_file="$(ls "$work"/backups/daily/*.sha256)"

echo "3. Herstellen in een nieuwe, lege database met bin/restore.sh"
docker run -d --name "$project-restore-db" --network "$network" -e MYSQL_ROOT_PASSWORD=drill-root \
  -e MYSQL_DATABASE=matchpoint_restore -e MYSQL_USER=restore -e MYSQL_PASSWORD=restore mysql:8.4 >/dev/null
# Ready means reachable over TCP: on first start MySQL runs a temporary server without networking
# (the socket already answers then) and restarts, so a socket check can pass too early.
for _ in $(seq 1 90); do
  docker exec "$project-restore-db" mysql --protocol=TCP -h127.0.0.1 -urestore -prestore -e 'SELECT 1' matchpoint_restore >/dev/null 2>&1 && break; sleep 1
done
run_mysql_image -e DB_HOST="$project-restore-db" -e DB_DATABASE=matchpoint_restore -e DB_USERNAME=restore -e DB_PASSWORD=restore \
  mysql:8.4 bash /app/bin/restore.sh "/work/backups/daily/$(basename "$set_file")" --uploads /work/restored-uploads --yes

echo "4. Vergelijken"
count() { # <container> <user> <password> <database>
  docker exec "$1" mysql -u"$2" -p"$3" -N -B "$4" -e "
    SELECT CONCAT_WS(',', (SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM players), (SELECT COUNT(*) FROM presentation_slides),
      (SELECT COUNT(*) FROM schema_migrations), (SELECT COUNT(*) FROM sponsor_tiers), (SELECT COUNT(*) FROM tournaments))" 2>/dev/null
}
source_counts="$(count "$(compose ps -q database-test)" matchpoint_test matchpoint_test matchpoint_test)"
restored_counts="$(count "$project-restore-db" restore restore matchpoint_restore)"
echo "   bron:      $source_counts (users, players, slides, migrations, tiers, tournaments)"
echo "   hersteld:  $restored_counts"
[[ "$source_counts" == "$restored_counts" ]] || { echo "FOUT: database verschilt na herstel." >&2; exit 1; }
diff -r "$work/uploads" "$work/restored-uploads" >/dev/null || { echo "FOUT: uploads verschillen na herstel." >&2; exit 1; }
echo "   uploads:   gelijk ($(find "$work/restored-uploads" -type f | wc -l | tr -d ' ') bestanden, inclusief .htaccess)"

echo "5. Retentie: 20 extra dagelijkse sets → 14 blijven over"
for day in $(seq -w 1 20); do
  for ext in sql.gz uploads.tar.gz sha256; do touch "$work/backups/daily/matchpoint-202601${day}-000000.$ext"; done
done
run_mysql_image -e DB_HOST=database-test -e DB_DATABASE=matchpoint_test -e DB_USERNAME=matchpoint_test -e DB_PASSWORD=matchpoint_test \
  -e HOME=/work mysql:8.4 bash /app/bin/backup.sh --uploads /work/uploads --target /work/backups >/dev/null
kept="$(ls "$work"/backups/daily/*.sha256 | wc -l | tr -d ' ')"
[[ "$kept" == "14" ]] || { echo "FOUT: $kept dagelijkse sets bewaard in plaats van 14." >&2; exit 1; }
ls "$work"/backups/daily/*.sha256 | grep -q "matchpoint-20260101" && { echo "FOUT: oudste set niet opgeruimd." >&2; exit 1; }
echo "   bewaard:   $kept dagelijkse sets, de oudste zijn opgeruimd"

echo "Hersteloefening geslaagd."
