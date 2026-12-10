#!/usr/bin/env bash
# Copies ALL your data from the Render database into the new server.
# Usage:  ./migrate-from-render.sh "postgres://USER:PASSWORD@HOST/DBNAME"      (Render → your database → "External Database URL")
# The old database is only read, never changed. The new database is replaced.
set -euo pipefail
SRC="${1:?Give the Render External Database URL as the first argument}"
cd "$(dirname "$0")"
D="sudo docker compose"
echo "▶ Dumping from Render (read-only)…"
sudo docker run --rm postgres:17-alpine pg_dump "$SRC" --no-owner --no-acl --clean --if-exists > /tmp/render-dump.sql
echo "   $(wc -c < /tmp/render-dump.sql) bytes"
echo "▶ Pausing the API and replacing the new database…"
$D stop api
$D exec -T db psql -U glob -d glob_erp -v ON_ERROR_STOP=1 -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
$D exec -T db psql -U glob -d glob_erp -v ON_ERROR_STOP=0 -q < /tmp/render-dump.sql > /tmp/restore.log 2>&1 || true
echo "▶ Row counts in the new database:"
$D exec -T db psql -U glob -d glob_erp -tA -c "SELECT 'customers', count(*) FROM customers UNION ALL SELECT 'invoices', count(*) FROM invoices UNION ALL SELECT 'vehicle_papers', count(*) FROM vehicle_papers" 2>&1 || true
$D start api
rm -f /tmp/render-dump.sql
echo "✅ Done. If a count above looks wrong, see /tmp/restore.log and do not switch over yet."
