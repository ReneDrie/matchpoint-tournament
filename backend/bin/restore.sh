#!/usr/bin/env bash
# Restores a backup made by bin/backup.sh. Overwrites the database and replaces the uploads.
#
#   bin/restore.sh <pad naar matchpoint-…sha256> --uploads <map met uploads> --yes
#
# Checks the checksums first. The current uploads folder is kept next to it as
# <uploads>.before-restore-<tijd>. Database settings as in bin/backup.sh.
set -euo pipefail
umask 077

app_root="$(cd "$(dirname "$0")/.." && pwd)"
checksum="${1:-}"; shift || true
uploads="${UPLOADS_DIR:-}"; confirmed=no
while [[ $# -gt 0 ]]; do
  case "$1" in
    --uploads) uploads="$2"; shift 2 ;;
    --yes) confirmed=yes; shift ;;
    *) echo "Onbekende optie: $1" >&2; exit 2 ;;
  esac
done
[[ -f "$checksum" && "$checksum" == *.sha256 ]] || { echo "Geef het .sha256-bestand van de backup op." >&2; exit 2; }
[[ -n "$uploads" ]] || { echo "Geef de uploadmap op met --uploads <map>." >&2; exit 2; }
[[ "$confirmed" == yes ]] || { echo "Dit overschrijft de database en de uploads. Herhaal met --yes." >&2; exit 2; }

if [[ -f "$app_root/.env" ]]; then
  while IFS='=' read -r key value; do
    [[ "$key" =~ ^DB_(HOST|PORT|DATABASE|USERNAME|PASSWORD)$ ]] || continue
    [[ -n "${!key:-}" ]] && continue
    value="${value%\"}"; value="${value#\"}"; value="${value%\'}"; value="${value#\'}"
    export "$key=$value"
  done < "$app_root/.env"
fi
: "${DB_DATABASE:?DB_DATABASE ontbreekt}" "${DB_USERNAME:?DB_USERNAME ontbreekt}"

base="${checksum%.sha256}"
(cd "$(dirname "$checksum")" && sha256sum -c "$(basename "$checksum")")

defaults="$(mktemp)"
trap 'rm -f "$defaults"' EXIT
printf '[client]\nhost=%s\nport=%s\nuser=%s\npassword=%s\n' "${DB_HOST:-localhost}" "${DB_PORT:-3306}" "$DB_USERNAME" "${DB_PASSWORD:-}" > "$defaults"

gunzip -c "$base.sql.gz" | mysql --defaults-extra-file="$defaults" "$DB_DATABASE"

if [[ -d "$uploads" ]]; then
  mv "$uploads" "$uploads.before-restore-$(date -u +%Y%m%d-%H%M%S)"
fi
mkdir -p "$uploads"
tar -xzf "$base.uploads.tar.gz" -C "$uploads"
echo "Hersteld uit $(basename "$base"). Controleer daarna /api/health en log in op het beheer."
