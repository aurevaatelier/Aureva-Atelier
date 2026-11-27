#!/usr/bin/env bash
# Logical backup of a PostgreSQL database (read-only: pg_dump never modifies the source).
#
#   infrastructure/db/backup.sh "<DATABASE_URL>" [output-dir]
#
# Writes <output-dir>/<db>-<UTC timestamp>.dump (custom format, compressed) and a matching
# .counts manifest (exact row count per table) used by restore-check.sh to prove a restore is
# complete. Uses the postgres:16 Docker image, so no local PostgreSQL tools are needed.
# The output contains customer data: keep it out of Git (backups/ is ignored) and store it encrypted.
set -euo pipefail

URL="${1:?usage: backup.sh <DATABASE_URL> [output-dir]}"
OUT="${2:-backups}"
mkdir -p "$OUT"

# Inside the container, "localhost" is the container itself: point local URLs at the host.
DURL="$(printf '%s' "$URL" | sed -E 's#@(localhost|127\.0\.0\.1)([:/])#@host.docker.internal\2#')"
# Prisma's ?schema= parameter is not understood by libpq tools.
DURL="$(printf '%s' "$DURL" | sed -E 's#([?&])schema=[^&]*&?#\1#; s#[?&]$##')"
DB="$(printf '%s' "$URL" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE="$OUT/$DB-$STAMP"
PG="postgres:16-alpine"

echo "Backing up database '$DB' ..."
docker run --rm "$PG" pg_dump --format=custom --compress=9 --no-owner --no-privileges "$DURL" > "$BASE.dump"

# Exact row counts for every table, for verification after a restore.
docker run --rm -i "$PG" psql "$DURL" -At -v ON_ERROR_STOP=1 > "$BASE.counts" <<'SQL'
SELECT format('SELECT %L || ''|'' || count(*) FROM %I.%I;', table_name, table_schema, table_name)
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name
\gexec
SQL

SIZE="$(wc -c < "$BASE.dump" | tr -d ' ')"
SUM="$(sha256sum "$BASE.dump" | cut -d' ' -f1)"
echo "$SUM  $(basename "$BASE.dump")" > "$BASE.sha256"
echo "Wrote $BASE.dump ($SIZE bytes), $BASE.counts ($(wc -l < "$BASE.counts" | tr -d ' ') tables), $BASE.sha256"
