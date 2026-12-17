# HMS P0 Security Hardening — Updated Implementation & Verification

**Date:** 2026-12-08 (Asia/Karachi)  
**Branch:** `security/hms-p0-hardening`  
**Isolated worktree:** `/home/taimoor-malik/Documents/HMS-p0-hardening`  
**Original baseline:** `5ab2bbe`  
**Status:** **P0 Development Verified — Operational Release Gates Pending**  
**Internet deployment:** **NO-GO until operational gates and final staging sign-off.**

## Agreed scope
Biometric hardware is **deferred for this client release**. The existing Nitgen integration source is preserved. `BIOMETRIC_ENABLED=false` disables matching endpoints with HTTP 503; no mock matching is permitted in production. Password authentication remains available independently.

## Completed implementation

### A — Password & session security
- Removed plaintext `displayPassword` from Prisma schema, Admin API DTOs, UI views and all writes.
- Admin may view/copy a newly entered password during creation or reset; existing saved passwords are not retrievable.
- Bcrypt salt cost 12; creation/reset validates minimum 12 characters and 72 UTF-8-byte upper limit.
- Database-backed session proof now binds signed JWT to current account password hash, role, and updatedAt. The `src/proxy.ts` (Next.js 16 Node runtime) guard and NextAuth callback both check account state.
- Password reset, role change, account deletion, and explicit Admin `Revoke Sessions` action invalidate previously issued credentials. `updatedAt` revocation is monotonic.
- **Operational gate remains:** existing runtime database still retains the previous plaintext password column and 7 account values; migrate/rotate only after explicit approval and tested backup.

### B — Secret security
- Removed unsafe auth/DB/biometric-secret fallbacks; production preflight checks required secrets and HTTPS.
- `.env` untracked in the isolated Git branch; original runtime file not deleted. Sanitized example templates and Git ignore rules.
- Historical Git copies/backups may still contain leaked secrets, requiring coordinated approved rotation.
- If old biometric templates were encrypted using NEXTAUTH_SECRET derivation, preserve decryption before any future secret rotation.

### C — Dependency compatibility
- Next.js 16.5.1, React 19.3.1; nine async dynamic API routes updated for Next.js 16.
- Production application build PASS and disposable Docker build PASS on node:20-alpine.
- `npm audit --omit=dev` returned zero reported vulnerabilities at verification time.

### D — Authorization, data exposure, controls
- Inventory of all 68 API files documented in `docs/P0_API_SECURITY_MATRIX_2026-12-08.md`.
- Access checks tightened for selected financial, patient, vendor, pharmacy and clinical routes. Sensitive doctor salary fields removed from general doctor selection response.
- Patient fingerprint hashes/templates no longer included in revised endpoint responses.
- JWT session revocation and one-process login attempt throttling implemented.
- Production deployment must remain single-instance for in-memory rate limiting, or use centralized persistent limiter before scaling. Reverse proxy should also rate-limit auth requests.

### E — Network and optional biometric
- Unsafe Host-header localhost authentication bypass removed.
- Legacy WebAuthn routes with incomplete signature validation disabled in production.
- Reverse-proxy/header trust is explicit; production Compose binds application to loopback proxy port, DB internal, requires specific Admin allowlist.
- Base security headers and optional HSTS added; HTTPS, hardened CSP and external proxy configuration must be verified in an actual staging/production edge.

### F — Verified tests

| Check | Result |
|---|---|
| TypeScript | PASS |
| Next.js production application build | PASS |
| Unit/security/preflight tests | **10/10 PASS** |
| Authenticated role and revocation E2E | **21/21 PASS** |
| Anonymous GET endpoint sweep | **47 checked, 0 unauthorized successful reads** |
| Anonymous mutation endpoint sweep | **53 checked, 0 unauthorized successful writes** |
| Password reset old-session rejection | PASS, HTTP 401 |
| Role change old-session rejection | PASS, HTTP 401 |
| Explicit Admin revocation old-session rejection | PASS, HTTP 401 |
| Isolated PostgreSQL `prisma db push` | PASS |
| Plaintext password column cleanup migration (isolated) | PASS, retained 4/4 users |
| Isolated PostgreSQL backup + restore | PASS, restored 4/4 users |
| Re-running idempotent migration | PASS |
| Production preflight positive/negative tests | PASS |
| Docker image build on node:20-alpine | PASS |
| Docker production-mode config preflight + /login | PASS, HTTP 200 |
| Biometric disabled with `BIOMETRIC_ENABLED=false` | PASS, HTTP 503 |
| Dependency vulnerability audit | 0 reported vulnerabilities |
| `git diff --check` | PASS |

Tests used generated accounts in an **isolated local PostgreSQL 16 test database**, port 55439, and an independent HTTP runtime on port 3102. No existing HMS user credentials, production user records or patient records were read for the E2E tests. Expected HTTP 503 outcomes from disabled biometric routes were excluded from the unauthorized-access failure count.

## Remaining operational release gates

1. **Separate approval mandatory:** take verified live database backup, apply reviewed plaintext-column migration, reset/rotate the seven affected users' passwords and invalidate previous sessions.
2. **Separate approval mandatory:** rotate previously exposed historical DB/auth secrets with explicit recovery plan; preserve encrypted biometric template compatibility.
3. Deploy candidate to isolated release staging after planned approval, using real client domain and HTTPS reverse proxy, with trust boundaries, Admin IP allowlist, security headers, TLS renewal, logs and alarms tested.
4. Complete broader clinical/financial IDOR and user acceptance scenarios before client delivery; 21 E2E security cases are targeted regression evidence, not a full penetration-test certification.
5. Physical biometric functionality remains deferred. Never enable old WebAuthn production handlers without compliant signature verification.
6. Confirm no conflict with existing production Docker runtime or database, then obtain explicit go/no-go.

## Rollback and safety
- Original `/home/taimoor-malik/Documents/HMS` source and existing running containers untouched.
- No changes to live PostgreSQL volumes, real passwords, real JWT secrets, unrelated projects, or public endpoints.
- Changes remain uncommitted on isolated branch; no push/merge/deploy.
- Migrations must be preceded by independently restored backup validation. Rollback cannot reintroduce the unsafe plaintext column.

## Decision
**P0 engineering development and targeted integration verification pass, with biometric hardware excluded.** The internet release is **not approved**, pending live migration/rotation approval, production-edge verification and formal acceptance. **P1 development/testing may proceed in the isolated worktree without applying unfinished operational changes to production.**
