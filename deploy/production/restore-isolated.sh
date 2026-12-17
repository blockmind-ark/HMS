#!/usr/bin/env bash
# Safeguard: restore into a dedicated disposable TEST database container only.
set -Eeuo pipefail
: "${RESTORE_CONTAINER:?}"
: "${RESTORE_DB:?}"
: "${RESTORE_USER:?}"
: "${BACKUP_FILE:?}"
: "${BACKUP_PASSPHRASE_FILE:?}"
[[ "$RESTORE_CONTAINER" == hms_*restore* ]] || { echo "Use an isolated restore-only container"; exit 1; }
[[ "$RESTORE_DB" == *restore* ]] || { echo "Use a restore-only database"; exit 1; }
[[ "${ACKNOWLEDGE_TEST_RESTORE:-}" == "ISOLATED_ONLY" ]] || { echo "Explicit isolated restore acknowledgement required"; exit 1; }
test -r "$BACKUP_FILE"
test -r "$BACKUP_PASSPHRASE_FILE"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass "file:$BACKUP_PASSPHRASE_FILE" -in "$BACKUP_FILE" \
  | docker exec -i "$RESTORE_CONTAINER" \
    pg_restore --no-owner --no-acl -U "$RESTORE_USER" -d "$RESTORE_DB"
echo "Isolated restore completed. Compare table counts and run application integrity checks."
