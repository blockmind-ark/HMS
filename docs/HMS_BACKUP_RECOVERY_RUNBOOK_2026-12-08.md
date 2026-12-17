# HMS — Backup & Disaster Recovery Runbook
**Prepared 2026-12-08 | PREPARED, NOT SCHEDULED OR ACTIVATED**

## Existing implemented tooling
- `deploy/production/backup-hms.sh`: encrypted pg_dump pipeline, PBKDF2 AES-256-CBC, archive listing integrity check, opt-in retention pruning.
- `deploy/production/restore-isolated.sh`: guarded restore into explicitly named isolated restore container only.
- `deploy/production/ops-check.sh`: read-only health and backup-freshness inspection (requires approved URL/backup directory).
- `deploy/production/README.md`: deployment approval and recovery runbook.
- Current backup script syntax validated; full encrypted restore had passed in preceding P2 isolated staging. This final execution independently validated `pg_dump -Fc` backup and restoration of a synthetic database before a one-way migration.

## Recommended operating parameters (not SLAs)
- Daily encrypted logical backup, with retention at least 14 days, subject to hospital/client retention rules.
- Off-host encrypted copy with independent permissions and key custody; store neither backup decryption keys nor backups in the repo.
- Proposed RPO <= 24 hours; RTO <= 4 hours, to be measured by a full real-host rehearsal.
- Verify archive structure after each backup. Quarterly isolated full restore with cross-table counts and application smoke test.
- Monitoring/alerting: no successful backup within 26 h, DB/readiness 503 >2 min, >80% disk, >85% sustained memory, repeated login failures.

## Secure automated schedule (approval prerequisite)
1. Provision a secure dedicated backup directory, encryption key file (chmod 0600), offsite destination and least-privilege backup operator.
2. Validate `POSTGRES_USER`, `POSTGRES_DB`, Compose file path and service `postgres_prod` on exact authorized host.
3. Run backup script manually with test data; verify encryption/decryption, psql restore listing and available disk.
4. Restore into a disposable PostgreSQL instance. Reconcile Patient, Invoice, Visit, PharmacySale, MedicineReturn, ShiftClosing, DoctorPayroll and DoctorAttendance counts.
5. Enable root-owned systemd timer/cron **only after separate approval**. Configure alerts and off-host delivery.
6. Test failure notification for missing backup passphrase, full disk, backup file corruption and expired backup.

## Disaster response
- Incident operator confirms scope and stops incoming writes before any recovery affecting money or patient records.
- For accidental deletion or corruption: select verified backup, derive recovery point, restore to isolated DB, validate clinical/financial consistency and gain approval before promotion.
- For failed code deployment: revert to last schema-compatible application image, never blindly downgrade DB.
- For compromised secrets: revoke tokens, rotate credentials via approved sequence, notify affected operators and check encrypted backup/history exposure.
- Maintain incident audit: approver, UTC timestamps, backup ID/hash, image digest, migration ID, restoration outcome, recovery duration, data-loss estimate.

## Current verification and operational gaps
**Verified:** backup tooling exists; shell syntax valid; isolated backup/restore and migration rehearsal PASS; earlier P2 encrypted backup restore PASS.
**Not verified live:** current production-host schedule, off-host destination, alarm delivery, SLA, real client outage/recovery drill, and live backup retention.
**Safety:** no production cron, volume deletion, live restore, credential modification or secret exposure performed.
