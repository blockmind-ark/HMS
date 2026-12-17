# HMS — Final Security Sign-off Review
**Date:** 2026-12-08 | **Status:** RELEASE CANDIDATE VERIFIED; LIVE SECURITY SIGN-OFF NOT GRANTED
**Scope:** /home/taimoor-malik/Documents/HMS-p0-hardening (branch security/hms-p0-hardening)
**Existing live application:** untouched.

## Grounded evidence gathered in this final execution
- Confirmed previously verified release image exists: `hms-p2-release-candidate:20261208`, local image digest `sha256:a41b5c360fbce8086b8ab556e10fc585dee6ed10cb90352a39f623d39ef812d4`. Image digest identifies the local build; no signed provenance/registry digest supplied.
- Baseline Git commit is `5ab2bbe`; isolated branch has extensive uncommitted implementation from P0/P1/P2. The candidate was built from that evolving worktree, not solely from the baseline commit; do not assert reproducible source-to-image provenance without an immutable commit/attestation.
- `node --test tests/p0-security.test.cjs tests/p0-production-config.test.cjs`: 10/10 PASS.
- `npx tsc --noEmit --pretty false`: PASS.
- `npm audit --omit=dev`: 0 reported vulnerable dependencies at time of check.
- `docker compose --env-file .env.prod.example -f docker-compose.prod.yml -f deploy/production/compose.proxy.yml config`: PASS.
- `git diff --check`: PASS.
- Production image remains unmodified. No live password, session secret or DB credential has been rotated.

## Read-only live database metadata (NO passwords retrieved)
- Total User rows: **7**.
- Rows with nonempty `displayPassword` column: **7**.
- Rows with bcrypt-style password hash prefix: **7**.
- This alone is a release-blocking exposure. The running source is still the old `hms_app_git_5ab2bbe`, not the hardened candidate.
- Existing patient data: 3 records at metadata snapshot; no medical fields read.
- Original project's `.env` remains tracked by original Git baseline; the isolated branch previously untracked it. Existing Git history may have exposed secrets, so rotation/revocation assessment is required.

## Final isolated migration rehearsal (current execution)
1. Created new local PostgreSQL 16 disposable cluster (127.0.0.1:55441) and fresh database.
2. Applied current Prisma schema and temporarily added legacy `displayPassword` column in the disposable database.
3. Created one synthetic test user, performed `pg_dump -Fc`, restored into separate disposable database, both source and restored user count = 1.
4. Applied `20261208_p0_remove_plaintext_password/migration.sql`: user count remained 1; legacy column count 0.
5. Re-applied migration safely: PASS. Stopped isolated PostgreSQL process.
6. **No writes to the existing live database.** Prior P0 session reset/role-change tests remain historical test evidence; they were not rerun end-to-end in this execution.

## Security control status
| Control | Status | Basis |
|---|---|---|
| Password hashing and new-password-only view/copy | Implemented; targeted tests PASS | Hardened isolated source |
| Session revocation on password/role change | Previously tested, not rerun here | P0 authenticated E2E history |
| P0 security/unit/preflight tests | PASS | 10/10 current |
| Sensitive data/RBAC/IDOR | Previously tested; staging revalidation still required | P0/P1 reports |
| Dependency vulnerabilities | PASS in current npm audit | 0 reported |
| Production Compose/proxy syntax | PASS | Current offline validation |
| Real client production HTTPS/TLS and secure-cookie end-to-end | Pending physical environment | Domain/host not approved/provided |
| In-memory login limiter, multi-replica topology | Conditional | Use single instance or centralized limiter |
| Live plaintext cleanup | BLOCKED pending explicit approval | 7 affected accounts |
| Live credential/session + secret rotation | BLOCKED pending explicit approval | Historical tracked secrets |
| Physical fingerprint reader | DEFERRED | Biometric disabled |

## Required approval before live security changes
Explicitly authorize a maintenance window, verified recent backup and isolated restore, current credential reset/invalidation method, production secret replacement and change owner. Passwords must never be exported or displayed. Preserve ability to decrypt historically encrypted biometric data before any auth-secret change.

**Security sign-off:** NO-GO for public deployment. The development candidate may proceed to formal client acceptance and authorized staging only.
