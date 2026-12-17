# HMS — Controlled Production Migration & Credential Rotation Runbook
**Prepared 2026-12-08. DOCUMENTATION ONLY; LIVE EXECUTION NOT APPROVED.**

## Preconditions / approval
- Named owner approves host/DB, exact environment, maintenance window, service outage acceptance and rollback owner.
- Capture current live image tag/digest, complete DB schema/migration version, auth service configuration and backup destination without exposing secret contents.
- Verify a fresh encrypted backup and independent restoration; inspect restored row counts and database constraints.
- Confirm all affected accounts and owners. Metadata snapshot currently reports 7/7 historical populated `displayPassword` records; refresh counts at execution time.
- Plan user-notification + one-time password setting / secure reset. Avoid sending passwords in plain email, tickets or chat.
- Identify NEXTAUTH_SECRET / DB password historical exposure and possible biometric encryption key dependency before rotation.

## Dry-run evidence (this execution)
- PostgreSQL 16 disposable database; synthetic user and legacy plaintext column.
- Preflight `pg_dump -Fc` and independent restore successful; 1/1 user preserved.
- `prisma/migrations/20261208_p0_remove_plaintext_password/migration.sql` successfully removes legacy column without deleting user.
- Idempotent re-run successful. Test cluster stopped.
- No current real user records changed.

## Proposed controlled execution sequence (requires separate written permission)
1. Announce maintenance, block new logins and writes, verify exact target server identity, root/user access and sufficient storage.
2. Record current PostgreSQL version, Prisma migration baseline and connection count. Confirm whether production uses historical schema beyond this release candidate.
3. Create fresh encrypted logical backup to secure/off-host storage; verify its pg_restore listing, then restore to a **separate database** and reconcile counts.
4. Prepare future credentials/invites in secured channel without retrieving existing `displayPassword` values.
5. Deploy a schema-compatible hardened application or enter a controlled maintenance state such that legacy app versions cannot write `displayPassword`.
6. Run the reviewed one-way migration with approved migration runner; explicitly verify legacy column is absent and all User records remain.
7. Rotate all affected account passwords through approved reset flow; revoke sessions for each affected account and validate obsolete JWT rejection.
8. Rotate historically exposed NextAuth and DB secrets in dependency order; validate Prisma connectivity and safe service restart. Preserve or migrate biometric encryption materials first.
9. Verify four roles, medical access boundaries, receipts, finance/POS and readiness endpoints with permitted synthetic test identities.
10. Document old/new image identities, migration ID, backup ID, approvals, verification and incident contact; begin monitoring.

## Rollback and failure modes
- Removing plaintext credentials is intentionally **forward-only**; never restore a `displayPassword` column as part of a code rollback.
- Application rollback allowed only to a version compatible with the post-migration schema (old image `hms_app_git_5ab2bbe` is NOT assumed compatible).
- If authentication or DB connection fails after secret change: use tested secure rollback configuration through approved operators, invalidate any exposed tokens, and do not disclose secrets in logs.
- If schema/application mismatch prevents safe service: keep it offline, run approved forward-fix, or restore verified backup to isolated recovery target before any live restoration authorization.
- Do not use `prisma db push` on the live system. Follow reviewed migration process and check `_prisma_migrations` baseline.
- Verify encrypted backup retention and destruction policy for legacy secrets; retired backups may still contain old plaintext credentials.

## Approval checklist
- [ ] Live target and change window explicitly approved
- [ ] Fresh backup + full restore independently verified
- [ ] Credential owner distribution/reset strategy approved
- [ ] Biometric encryption compatibility accounted for
- [ ] Production database migration approved
- [ ] Live credential rotation and session invalidation approved
- [ ] Application/service deployment approved
- [ ] Documented go/no-go owner and rollback owner

**Current gate:** all checkboxes pending real-operator acceptance. DO NOT RUN destructive procedures based on this document alone.
