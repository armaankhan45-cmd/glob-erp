#!/usr/bin/env bash
# Nightly full database dump, kept for 14 days. Copy these files off the server now and then.
set -euo pipefail
cd "$(dirname "$0")"
OUT="$HOME/glob-erp-backups"; mkdir -p "$OUT"
sudo docker compose exec -T db pg_dump -U glob -d glob_erp --no-owner --no-acl | gzip > "$OUT/glob-erp-$(date +%F-%H%M).sql.gz"
find "$OUT" -name 'glob-erp-*.sql.gz' -mtime +14 -delete
