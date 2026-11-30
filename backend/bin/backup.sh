#!/usr/bin/env bash
# Backup of the Matchpoint database and uploaded files, with retention.
#
#   bin/backup.sh --uploads <map met uploads> [--target <backupmap>]
#
# Writes <target>/daily/matchpoint-<UTC tijd>.{sql.gz,uploads.tar.gz,sha256}; on Sundays the set is
# also copied to <target>/weekly/. Keeps the newest 14 daily and 8 weekly sets.
# Database settings come from the environment or from .env in the application root (DB_HOST,
# DB_PORT, DB_DATABASE, DB_USERNAME, DB_PASSWORD). The password never appears on a command line.
# Optional: BACKUP_SYNC_COMMAND is run afterwards (with BACKUP_DIR set) to copy the sets off the
# server, for example an rclone or rsync command. See docs/RUNBOOK_EVENT_DAY.md.
set -euo pipefail
umask 077

app_root="$(cd "$(dirname "$0")/.." && pwd)"
target="${BACKUP_DIR:-$HOME/matchpoint-backups}"
uploads="${UPLOADS_DIR:-}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --uploads) uploads="$2"; shift 2 ;;
    --target) target="$2"; shift 2 ;;
    *) echo "Onbekende optie: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$uploads" && -d "$uploads" ]] || { echo "Geef de uploadmap op met --uploads <map>." >&2; exit 2; }

# Read DB_* from .env without executing it; the environment wins.
if [[ -f "$app_root/.env" ]]; then
  while IFS='=' read -r key value; do
    [[ "$key" =~ ^DB_(HOST|PORT|DATABASE|USERNAME|PASSWORD)$ ]] || continue
    [[ -n "${!key:-}" ]] && continue
    value="${value%\"}"; value="${value#\"}"; value="${value%\'}"; value="${value#\'}"
    export "$key=$value"
  done < "$app_root/.env"
fi
: "${DB_DATABASE:?DB_DATABASE ontbreekt}" "${DB_USERNAME:?DB_USERNAME ontbreekt}"

defaults="$(mktemp)"
trap 'rm -f "$defaults"' EXIT
printf '[client]\nhost=%s\nport=%s\nuser=%s\npassword=%s\n' "${DB_HOST:-localhost}" "${DB_PORT:-3306}" "$DB_USERNAME" "${DB_PASSWORD:-}" > "$defaults"

stamp="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p "$target/daily" "$target/weekly"
base="$target/daily/matchpoint-$stamp"

# --single-transaction: a consistent snapshot without locking the tables during the event.
# --no-tablespaces: shared hosting users lack the PROCESS privilege that tablespaces need.
# --set-gtid-purged exists only in MySQL's mysqldump, not in MariaDB's.
extra=()
mysqldump --help 2>/dev/null | grep -q -- '--set-gtid-purged' && extra+=(--set-gtid-purged=OFF)
mysqldump --defaults-extra-file="$defaults" --single-transaction --quick --routines --triggers \
  --no-tablespaces "${extra[@]}" "$DB_DATABASE" | gzip -9 > "$base.sql.gz.part"
mv "$base.sql.gz.part" "$base.sql.gz"
tar -czf "$base.uploads.tar.gz" -C "$uploads" .
(cd "$target/daily" && sha256sum "$(basename "$base.sql.gz")" "$(basename "$base.uploads.tar.gz")" > "$(basename "$base.sha256")")

if [[ "$(date -u +%u)" == "7" ]]; then
  cp "$base".* "$target/weekly/"
fi

prune() { # keep the newest $2 sets in $1 (names sort by time)
  local dir="$1" keep="$2" sets old
  shopt -s nullglob
  sets=("$dir"/matchpoint-*.sha256)
  shopt -u nullglob
  (( ${#sets[@]} > keep )) || return 0
  for old in "${sets[@]:0:${#sets[@]}-keep}"; do
    rm -f "${old%.sha256}".sql.gz "${old%.sha256}".uploads.tar.gz "$old"
  done
}
prune "$target/daily" 14
prune "$target/weekly" 8

if [[ -n "${BACKUP_SYNC_COMMAND:-}" ]]; then
  BACKUP_DIR="$target" sh -c "$BACKUP_SYNC_COMMAND"
fi
echo "Backup klaar: $base.{sql.gz,uploads.tar.gz,sha256}"
