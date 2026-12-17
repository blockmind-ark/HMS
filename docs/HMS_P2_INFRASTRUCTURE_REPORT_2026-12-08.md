# HMS — P2 Infrastructure & Security Verification
**Date:** 2026-12-08
**Worktree:** /home/taimoor-malik/Documents/HMS-p0-hardening
**Scope:** Isolated staging and configuration preparation; no public deployment.

## P2-A Hardened container architecture — VERIFIED IN ISOLATION
- Multi-stage Node 20 Alpine Dockerfile with Next.js standalone tracing (~76 MB standalone directory plus static assets).
- Hardened runtime runs as unprivileged UID 10001, with a read-only filesystem, temporary writable caches, dropped Linux capabilities, and no-new-privileges.
- Docker Compose now has health checks, restart policies, capped logs, PID/memory/CPU constraints and graceful shutdown.
- Postgres is internal-only; disposable staging Postgres container published no host ports. Source environment/secret files were not baked into final staged image.
- P2 image built and loaded; /login, /api/health/live and /api/health/ready HTTP 200 while database is connected. With unavailable database, readiness safely returned HTTP 503.
- Actual multi-node/high-availability operation not tested; current login limiter remains in-process and is scoped to single-instance deployment.

## P2-B HTTPS reverse proxy — VERIFIED WITH LOCAL TLS, REAL DOMAIN PENDING
- Validated deploy/production/Caddyfile using caddy:2.10.2-alpine (configuration accepted).
- Docker Compose base and optional proxy overlay passed offline config parsing.
- Local Caddy internal-CA TLS smoke returned HTTPS /login 200, /api/health/ready 200, /admin 403 and /api/admin/users 403 for unauthorized client IP.
- Injected spoofed X-Forwarded-For admin allowlist values; still 403 (Caddy remote_ip policy not bypassed).
- HSTS and frame denial confirmed in local TLS response.
- Baseline CSP with inline-compatible scripts is provided, not strict nonce/hash CSP. Harden CSP further after collecting violations and testing complete UI/PWA behavior.
- Actual DNS, CA-issued public certificate, mobile authenticated HTTPS cookie flow and external ingress configuration are NOT verified.

## P2-C Security controls — PARTIALLY VERIFIED
- Prior P0 10/10 static/security tests and 21/21 role tests PASS; revalidate after final container rebuild.
- No plaintext credential fields in isolated source/API responses, old sessions revoked when credentials/roles change.
- Remaining operational: the existing live database still contains historical plaintext password fields, and Git-history secrets require coordinated rotation after separate approval.
- Client IP proxy trust must be enabled only behind vetted Caddy edge, with ALLOWED_IPS_ADMIN and ALLOWED_DOMAINS_ADMIN explicit.
- All biometric authentication remains disabled for initial production release.

## P2-D Monitoring — PREPARED, ACTIVATION PENDING
- Docker health checks (readiness DB), capped JSON logs, separate live/readiness routes, and deploy/production/ops-check.sh read-only operational check.
- Proposed alerts documented; no live alert schedules/integrations installed.
- Prisma internal exception logger suppressed in production to reduce sensitive error output; API middleware and audit log still need controlled retention/transport policies.

## P2-E Backups & disaster recovery — PREPARED / PARTIALLY VERIFIED
- deploy/production/backup-hms.sh: encrypted pg_dump with PBKDF2 AES-256-CBC, archive listing verification, restrictive umask, retention pruning opt-in.
- deploy/production/restore-isolated.sh: explicit restore-only target and acknowledgement.
- Encrypted archive generated from disposable P2 schema database and archive listing validated (34 table entries); decrypted archive was also restored into a separate disposable test database with 34 tables.
- P1 complete logical backup and restore tested with matching data counts from eight tables; full encrypted restore in the isolated staging database was verified; a fresh production-host recovery drill remains pending authorization.
- Backup scheduler/off-host retention and verified RPO/RTO require authorized host deployment.

## P2-F Deployment and rollback — DOCUMENTED
- deploy/production/README.md contains approval gate, configuration, migration, health and rollback steps.
- Docker images require release tag and database image identifier; do not use mutable latest in release.
- Existing custom database image must not be replaced by official PostgreSQL image without exact-version and data compatibility checks.
- Database rollback is forward-only for removal of plaintext credentials; application downgrade cannot restore plaintext password storage.

## Verification summary
| Check | Result |
|---|---|
| Multi-stage Node 20 image | PASS |
| Container privilege/capability controls | PASS |
| Isolated app + PostgreSQL readiness | PASS |
| Offline Docker Compose + Caddy validation | PASS |
| Local internal-CA HTTPS proxy routing | PASS |
| Admin IP deny and spoofed XFF attempt | PASS |
| Basic security headers | PASS |
| Encrypted dump/archive listing and isolated restore (34 tables) | PASS |
| Production data migration and secret rotation | PENDING APPROVAL |
| Real domain/CA certificate and authenticated cookie flow | PENDING |
| Production monitoring/backup schedule | PENDING APPROVAL |
| Client printer/LAN/medical workflow sign-off | PENDING UAT |

**P2 verdict:** Production-like infrastructure preparation and local staging verification substantially pass. Actual client production edge and operating procedures are not active, so P2 is **VERIFIED IN LOCAL STAGING — LIVE OPERATIONAL GATES PENDING**. Not a public go-live authorization.

## Final repeat verification
- Final Node20 release candidate image tag `hms-p2-release-candidate:20261208` passed non-root read-only process, live/ready HTTP 200 against disposable PostgreSQL and absence of embedded .env.
- Security unit/preflight tests: 10/10 PASS; TypeScript PASS; dependency audit: 0 reported vulnerabilities.
- P1 final regression repeat: 58/58 integration and 16/16 browser checks PASS.
