#!/usr/bin/env bash
# HMS operations check; observational only. Configure approved host access first.
set -Eeuo pipefail
: "${HMS_PUBLIC_URL:?}"
: "${BACKUP_DIR:?}"
: "${BACKUP_MAX_AGE_HOURS:=26}"
[[ "$HMS_PUBLIC_URL" == https://* ]] || { echo 'Expected HTTPS URL'; exit 1; }
curl -fsS --max-time 10 "${HMS_PUBLIC_URL%/}/api/health/ready" -o /dev/null || { echo 'ALERT: HMS readiness failed'; exit 1; }
echo 'Application readiness: PASS'
docker compose -f "${COMPOSE_FILE:-docker-compose.prod.yml}" ps --format 'table {{.Name}}\t{{.Status}}'
df -h "$BACKUP_DIR"
recent="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'hms-*.dump.enc' -mmin "-$((BACKUP_MAX_AGE_HOURS*60))" -print -quit)"
[[ -n "$recent" ]] || { echo 'ALERT: No recent encrypted HMS backup'; exit 1; }
echo 'Encrypted backup freshness: PASS'
