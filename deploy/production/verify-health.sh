#!/usr/bin/env bash
# Read-only release gate: supply the approved real HTTPS domain.
set -Eeuo pipefail
: "${HMS_PUBLIC_URL:?Set approved HTTPS URL}"
[[ "$HMS_PUBLIC_URL" == https://* ]] || { echo "HTTPS required"; exit 1; }
endpoint="${HMS_PUBLIC_URL%/}"
curl --fail --silent --show-error --max-time 10 "$endpoint/login" -o /dev/null
curl --fail --silent --show-error --max-time 10 "$endpoint/api/health/ready" -o /dev/null
headers="$(curl -sSI --max-time 10 "$endpoint/login")"
for expected in strict-transport-security x-content-type-options x-frame-options; do
  echo "$headers" | tr '[:upper:]' '[:lower:]' | grep -q "^$expected:" || { echo "Missing HTTP security header: $expected"; exit 1; }
done
echo "HMS public read-only smoke passed. RBAC, admin IP restrictions, backup, and rollback still require separate checks."
