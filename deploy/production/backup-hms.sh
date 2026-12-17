#!/usr/bin/env bash
# HMS encrypted PostgreSQL backup — PREPARED, not scheduled.
set -Eeuo pipefail
umask 077
: "${BACKUP_DIR:?Use an approved encrypted/off-host backup directory}"
: "${BACKUP_PASSPHRASE_FILE:?Point to a root-owned passphrase file}"
: "${POSTGRES_USER:?}"
: "${POSTGRES_DB:?}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
test -r "$BACKUP_PASSPHRASE_FILE"
name="hms-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
temporary="$(mktemp "$BACKUP_DIR/.hms-backup-XXXXXXXX")"
trap 'rm -f "$temporary"' EXIT

docker compose -f "$COMPOSE_FILE" exec -T postgres_prod \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
      -pass "file:$BACKUP_PASSPHRASE_FILE" -out "$temporary"

test -s "$temporary"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass "file:$BACKUP_PASSPHRASE_FILE" -in "$temporary" \
  | docker compose -f "$COMPOSE_FILE" exec -T postgres_prod pg_restore -l > /dev/null
mv "$temporary" "$BACKUP_DIR/$name"
trap - EXIT
echo "Encrypted HMS backup created and archive listing verified: $name"
if [[ "${ENABLE_BACKUP_PRUNE:-false}" == "true" ]]; then
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'hms-*.dump.enc' -mtime "+$RETENTION_DAYS" -print -delete
fi
