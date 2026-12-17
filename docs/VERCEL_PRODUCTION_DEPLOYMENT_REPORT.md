# HMS Vercel Production Deployment Report — 2026-12-11

Status: BLOCKED — pre-deployment checkpoint; not live.

- Source: HMS-p0-hardening; branch security/hms-p0-hardening.
- Neon AWS Singapore: connected using SSL; 36 tables including migration metadata; three migrations up to date; Prisma diff exit 0; LoginRateLimit present; displayPassword absent. No database writes or resets performed.
- Prisma 5.22.0 client generation passed.
- Account: hussainafaq81-7603; team BMA (bma-3922); project hms-production created and linked after approval.
- Production secrets DATABASE_URL, NEXTAUTH_SECRET and BIOMETRIC_ENCRYPTION_KEY added and verified encrypted. No overwrite.
- Security tests: 10/10 passed; TypeScript exit 0.
- Local vercel.json specifies Next.js and sin1; allowlisted in .vercelignore. Dry-run detects Next.js and 164 files; excludes .env files, database backups, seed files and local scanner services. No source uploaded. Runtime region not yet verified.
- Production preflight failed: NEXTAUTH_URL is local; portal restrictions disabled, admin IP/domain wildcards and trusted proxy flag missing. Admin public IP allowlist requires owner input. Production hostname must be verified and HTTPS configured. Local scanner endpoint cannot be used by cloud functions; password-only deployment pending configuration.
- Production build, live deployment, runtime logs and all four portal smoke tests pending. Live URL: none.
- Local linking generated .env.local and updated .gitignore; existing uncommitted changes retained. Original HMS, HQ server and unrelated projects untouched. No commit or push.

## Production deployment completion — 2026-12-11

- Supersedes the blocked checkpoint above. Owner approved worldwide authenticated portal access; Vercel-specific preflight profile permits wildcard client IPs with exact production hostname, while LAN preflight remains unchanged. Production biometric credential authentication explicitly disabled.
- Vercel project Next.js / Node 24.x; 16 production environment variables verified; original .env secrets synchronized without overwrite; production hostname and access policy derived from approved cloud configuration. Preview SSO retained, production publicly reachable.
- Security tests 11/11; TypeScript passed; local production build passed; cloud build passed with 64/64 static pages.
- Deployment dpl_82TsTx2kXr6hu2f4y98CVUvPGnbX: Ready; functions inspected in sin1 (build machine iad1).
- Live URL: https://hms-production-xi.vercel.app
- Smoke tests: root redirects to login; main and four role login pages HTTP 200; four protected portals redirect unauthenticated users to login; representative protected API routes HTTP 401; session endpoint HTTP 200; live and ready endpoints HTTP 200 (ready executes SELECT 1 on Neon); biometric endpoint HTTP 503 as intended; HSTS present on all tested responses.
- Authenticated four-role workflows and cross-role authorization remain unverified on production because existing account credentials were not supplied for testing. No dummy records or destructive tests performed.
- No commit or push; original HMS and HQ untouched. Local config, preflight, auth biometric guard and regression test changes retained in hardened worktree.
