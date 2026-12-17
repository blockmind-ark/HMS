# HMS Internet Production Readiness — P0/P1/P2 Execution Gates
Date: 2026-12-08
Scope: /home/taimoor-malik/Documents/HMS, Git baseline 5ab2bbe
Status: Audit in progress; deployment NOT approved.
Rules: Preserve live data and existing Docker services; no production credential rotation, database mutation, deployment, Git reset/clean/push without explicit authorization. No raw secrets in reports.

## Verified baseline
- Current app image hms-app:git-5ab2bbe, login HTTP 200; selected anonymous APIs return 401.
- Git clean at inspection; .env is TRACKED in Git.
- Compose production defines fallback DB password and auth secret and permissive portal restriction defaults.
- NextAuth includes an auth-secret fallback. 30-day JWT session maxAge; active/disabled checks need verification.
- Proxy client-IP helper reads x-forwarded-for without trusted-proxy boundary; verify spoof resistance.
- 68 route.ts files under src/app/api; middleware covers named role prefixes, not every unprefixed API.
- npm audit --omit=dev: one critical (next), one high (postcss). Upgrade requires regression tests.
- PostgreSQL runtime has no published host port; app currently binds host port 3000 on all interfaces.

## P0 — BLOCK internet release until all pass
1. Inventory every secret source / deployment env, determine exposure, rotate affected secrets via approved secure migration; protect active sessions and arrange rollback.
2. Remove hardcoded secret/password fallbacks, fail fast on missing env. Stop tracking .env *without deleting local runtime copy*, ensure ignore rules; assess Git history exposure and revoke/rotate leaked values. Never commit live secrets.
3. Patch Next.js/PostCSS using controlled lockfile changes and test supported upgrade route, verify npm audit and build.
4. Audit all API routes and server actions: session, role and resource ownership, least-privilege SELECT, mutation enforcement, cross-role denial, IDOR, data minimization (doctor compensation/PHI).
5. Validate biometric login token security and rate limiting against spoofable IP headers; refuse mock biometrics in production.
6. Lock down portal access architecture: trusted reverse proxy, server firewall, admin access control, secure HTTPS cookies, CSP/HSTS and other headers. Do not rely on IP check alone.
7. Tests: anonymous and four-role negative test matrix for each sensitive route. Document evidence and residual risks.

## P1 — Functional, data, availability gates
1. Inspect Prisma schema, migrations and transactional writes; test doctor enable/disable sync, attendance, payroll, reception, pharmacy POS, refunds, inventory, biometrics, audit logs.
2. Validate concurrency, stock consistency, receipts, financial calculations and race/double-submit protections.
3. Verify backup schedule, encryption and offsite retention; perform *isolated* restore drill with no writes to live DB.
4. E2E and smoke tests for all portals; TypeScript/build/lint, performance baseline, realistic role workflows.
5. Check privacy/access logging, data-retention requirements, log redaction, monitoring/alerts, health checks and restart recovery.

## P2 — Internet production infrastructure
1. Confirm client-approved domain, hosting model, expected traffic, internet access rules and jurisdiction/privacy requirements.
2. Provision isolated server and persistent storage, reverse proxy + TLS + automated renewal, internal-only Postgres, firewall, least privilege, pinned images and resource limits.
3. Set safe environment-specific configs; secret manager; CI build/release + artifact provenance, deployment checklist and rollback.
4. Stage on separate isolated environment with anonymized test data. Run P0/P1 gates again and external-facing security test.
5. Set monitoring, backups, recovery objectives, incident response, maintenance and operations handover.

## Release acceptance
- All critical/high security findings remediated and retested; no known auth bypass or sensitive data leak.
- Test matrix passes and restoration rehearsal succeeds with recovery evidence.
- HTTPS, production configuration, monitoring, rollback, and client UAT signed off.
- Authorized go/no-go decision before production deployment.

## Immediate next safe engineering batch
1. Create a P0 endpoint/role security matrix and secret inventory with values REDACTED.
2. Prepare focused code fixes in a separate branch/worktree only after checking dependencies/worktrees.
3. Run QA build, targeted tests and verify image configuration without touching live DB.

## P0 confirmed additional finding: plaintext password storage (2026-12-08)
- DB metadata-only aggregate: 7 User records; all 7 password columns have bcrypt-style '$2' prefix; all 7 have a populated displayPassword field. No password values were retrieved.
- User schema exposes displayPassword String?. Admin users GET selects/returns displayPassword; POST/PATCH save plaintext displayPassword; admin UI can reveal/copy it. Seed and reset-production-db script also populate plaintext passwords and include weak/demo credentials.
- P0 remediation: remove displayPassword from all DTOs and UI; eliminate plaintext writes, seed/reset defaults and any reveal/current-password feature; add non-destructive migration to null/drop field with authorized DB change, rotate/reset credentials for all affected users, invalidate sessions, review prior backups/logs and Git history; add regression tests preventing sensitive field serialization. Prefer one-time generated password or invite/reset link, never retrievable credentials.
- DB cleanup and rotation NOT performed, pending explicit approval; preserve live data and runtime.
