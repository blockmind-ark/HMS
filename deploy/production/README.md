# HMS Production Operations — Controlled Release Runbook
**Prepared:** 2026-12-08. **Not authorized for live execution.**

## Preflight (approval gate)
1. Confirm client-approved public domain, Debian host, DNS, HTTPS inbound firewall policy, and proxy ingress. For Admin access approve exact public/VPN IP/CIDR allowlist (no wildcard).
2. Obtain separate written approval for live data migration, rotation of the seven historical plaintext credentials, rotation of Git-exposed auth/DB secrets, and production deployment.
3. Back up the CURRENT live database and test a restore into a separate environment; record recovery duration, checksums and source/target table counts.
4. Preserve old biometric encryption derivation before rotating NEXTAUTH_SECRET. The biometric integration remains disabled in this release.
5. Never use example credentials or commit a real .env to Git. Store real secrets in access-controlled server files or secrets manager.
6. Inspect custom existing postgres image (previously taimoorsunny/hms-db-prod) before replacing with official pinned postgres 16.15. No DB image switch without validated compatibility.
7. Review migration SQL and database backup, and resolve schema baseline differences. Production runtime image is intentionally without Prisma CLI; execute approved migrations using a separate one-shot migration environment with Prisma CLI.

## Proposed staging/deployment flow (do NOT execute without approval)
- Inspect repo and test evidence (P0, P1, P2 reports), review release artifact/image digest.
- Configure HMS_APP_IMAGE to the approved, verified release image (prefer registry digest) and secure /etc/hms/production.env with root/owner-only permissions; do not use .env.prod.example as production credentials.
- Set HMS_ADMIN_CIDRS to actual allowed administrator IP ranges; ensure TRUST_PROXY_HEADERS=true only behind approved Caddy edge.
- Validate Compose without deployment:
  `docker compose --env-file /etc/hms/production.env -f docker-compose.prod.yml -f deploy/production/compose.proxy.yml config >/dev/null`
- Before any migration, create encrypted backup using deploy/production/backup-hms.sh with securely provisioned encryption passphrase file.
- Apply only approved, tested DB migrations with a controlled one-shot migration runner. Never run `prisma db push` against live production.
- Deploy tagged/pinned HMS application and Caddy after explicit go-live approval. Avoid mutable `latest` tags.
- Verify readiness, TLS chain, HSTS and CSP; check denied Admin IPs (including forged X-Forwarded-For); check login, four-role authorization, cookies and client workflows.
- Record image digest, migration version, backup ID, test evidence, and signed go/no-go.

## Rollback
- Keep the previously healthy application image/tag and its compatible PostgreSQL snapshot.
- Revert only application container to the previous verified image if a code-only release fails.
- Database migrations removing plaintext storage are intentionally forward-only: DO NOT reintroduce plaintext credentials as a rollback.
- For incompatible schema changes, invoke the approved DB rollback/forward-fix plan based on a VERIFIED backup and outage window, never by automatic application reset.
- If no compatible rollback path exists, keep the service unavailable rather than serving incorrect medical/financial information.

## Backups / monitoring / incident response
- Proposed backup frequency: nightly encrypted PostgreSQL logical backup plus off-host encrypted replication. Retain at least 14 daily backups subject to approved data-retention policy.
- Use scripts/backup-hms.sh equivalent under deploy/production; do not install a cron/systemd schedule before sign-off.
- Restore drills: initially before release, then at least quarterly. Proposed RPO <= 24 hours and RTO <= 4 hours are GOALS, not verified SLAs.
- Use docker healthchecks, capped JSON log rotation, read-only deploy/production/ops-check.sh, disk/backup freshness alerts and application audit logs.
- Suggested alerts: application readiness failure for >2 minutes, DB unavailable, >80% disk, >85% sustained memory, backup older than 26 hours, repeated authentication failures.
- Never log raw passwords, session cookies, biometric templates, patient medical records or authentication secrets.
- Assign named incident owner and backup-restore operator before production go-live.

## Deferred and pending
- Physical Nitgen biometric integration remains deferred; unverified routes disabled.
- Real domain, CA-signed public TLS certificate and the proxy-to-NextAuth secure login flow must be validated after DNS/client host decisions.
- Validate multi-PC LAN workflows, receipts/printers and client UAT with real devices (no live patient data during test unless approved).
- Perform coordinated rotation of exposed historical secrets and live credentials after explicit approval.
