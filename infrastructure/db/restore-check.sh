#!/usr/bin/env bash
# Proves a backup can be restored, WITHOUT touching any live database.
#
#   infrastructure/db/restore-check.sh backups/<db>-<stamp>.dump
#
# Restores the dump into a brand-new, uniquely named database on the LOCAL development PostgreSQL
# container (aureva-postgres), compares exact row counts with the .counts manifest written at
# backup time, checks the migration history, and then drops that scratch database.
# It refuses to run against anything but a fresh "restore_check_*" database.
set -euo pipefail

DUMP="${1:?usage: restore-check.sh <file.dump>}"
COUNTS="${DUMP%.dump}.counts"
SUMFILE="${DUMP%.dump}.sha256"
CONTAINER="${RESTORE_CONTAINER:-aureva-postgres}"
PGUSER="${RESTORE_PGUSER:-aureva}"
SCRATCH="restore_check_$(date -u +%Y%m%d%H%M%S)_$$"

[ -f "$DUMP" ] && [ -f "$COUNTS" ] || { echo "Need $DUMP and $COUNTS"; exit 2; }
if [ -f "$SUMFILE" ]; then
  (cd "$(dirname "$DUMP")" && sha256sum -c "$(basename "$SUMFILE")" > /dev/null) \
    || { echo "FAIL: checksum mismatch - the dump is corrupt or was altered"; exit 1; }
  echo "Checksum OK"
fi

psql_() { docker exec -i "$CONTAINER" psql -U "$PGUSER" -v ON_ERROR_STOP=1 -At "$@"; }
cleanup() { psql_ -d postgres -c "DROP DATABASE IF EXISTS \"$SCRATCH\"" > /dev/null || true; }
trap cleanup EXIT

case "$SCRATCH" in restore_check_*) ;; *) echo "refusing"; exit 2 ;; esac
psql_ -d postgres -c "CREATE DATABASE \"$SCRATCH\"" > /dev/null
echo "Restoring into isolated database $SCRATCH ..."
docker exec -i "$CONTAINER" pg_restore -U "$PGUSER" -d "$SCRATCH" --no-owner --no-privileges --exit-on-error < "$DUMP"

# Compare exact row counts table by table. The manifest is read on fd 3: `docker exec -i` inside
# the loop reads stdin and would otherwise swallow the rest of the manifest (only the first table
# would be checked).
fail=0
checked=0
while IFS='|' read -r -u 3 table want; do
  want="${want%$'\r'}"
  [ -n "$table" ] || continue
  got="$(psql_ -d "$SCRATCH" -c "SELECT count(*) FROM \"$table\"" < /dev/null)"
  got="${got%$'\r'}"
  checked=$((checked + 1))
  if [ "$got" != "$want" ]; then echo "MISMATCH $table: backup $want, restored $got"; fail=1; fi
done 3< "$COUNTS"

tables="$(wc -l < "$COUNTS" | tr -d ' ')"
rows="$(awk -F'|' '{s+=$2} END {print s+0}' "$COUNTS")"
migrations="$(psql_ -d "$SCRATCH" -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")"
[ "$checked" -eq "$tables" ] || { echo "Only $checked of $tables tables were checked"; fail=1; }
echo "Tables checked: $checked/$tables, rows: $rows, applied migrations: $migrations"
if [ "$fail" -ne 0 ]; then echo "RESTORE CHECK FAILED"; exit 1; fi
echo "RESTORE CHECK PASSED (scratch database dropped)"
