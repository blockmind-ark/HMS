# HMS — P1 Stability and Functional QA
**Date:** 2026-12-08
**Branch:** security/hms-p0-hardening
**Worktree:** /home/taimoor-malik/Documents/HMS-p0-hardening
**Gate:** P1 TECHNICAL VERIFICATION PASS (isolated synthetic staging); client UAT remains separate.

## Baseline and scope
- Continued from P0 checkpoint; original application and production database not modified.
- Four roles: ADMIN, RECEPTIONIST, DOCTOR, PHARMACIST. Biometric hardware deferred.
- Local synthetic PostgreSQL 16 on loopback port 55440; isolated Next 16 runtime on loopback port 3104.

## Confirmed defects fixed
1. Serialized receptionist invoice-number allocation within PostgreSQL transaction to prevent collisions under concurrent requests.
2. Rejected malformed financial values, excessive discounts, duplicate stock batches, cart price tampering, and returned HTTP 409 for concurrent stock conflicts.
3. Verified return prices against original sale price and disallowed excessive repeated returns.
4. Preserved historical doctor attendance/payroll when doctor disabled; blocked fresh attendance, prohibited deleting doctors with history.
5. Fixed Doctor portal React hydration mismatch caused by server/client time and environment-specific rendering.
6. Prevented reopening finalized daily closings, repeat administrative approvals and duplicate return restocking by state verification and transactional advisory lock.
7. Fixed doctor registry and dossier exposure for unlinked/inactive accounts and applied resource-level patient/visit ownership checks to clinical notes.

## Verified evidence
- 58/58 dedicated authenticated integration scenarios PASS: role-based login, core route rendering, receipt/visit concurrency, pharmacy stock, refund validation, doctor management/attendance/payroll, doctor IDOR, inventory purchase edit/delete, shift closing reject/resubmit/approve, double-approval protection, clinical notes, and transaction rollback.
- 16/16 automated real-Chrome desktop/mobile smoke checks PASS: four portals, login redirects, presence of UI, mobile route persistence, no unhandled browser exceptions.
- Restored disposable PostgreSQL backup and matched Patient, Invoice, Visit, PharmacySale, MedicineReturn, ShiftClosing, DoctorPayroll and DoctorAttendance table counts.
- Successful isolated server restart: /login HTTP 200 and existing synthetic invoice count retained.
- 25 authenticated patient-search requests on low-volume local synthetic dataset: p50 ~8 ms and p95 ~11 ms. This is **not** a production-load benchmark.
- TypeScript and Next.js production build PASS after fixes. Earlier P0 security tests 10/10 PASS (must be rerun before final release).

## Risk boundaries and acceptance
- No failing critical scenario in the executed P1 technical suite.
- Tested scenarios and evidence in tests/p1-financial-e2e.mjs and tests/p1-browser-smoke.cjs.
- Some UI workflows (printing, hardware scanners, real multi-PC LAN usage), realistic production-scale latency, real printer and customer UAT need client-side validation before final launch.
- Doctor diagnosis is a visit clinical-note workflow, not a standalone prescription management product; do not claim unimplemented features.
- Existing P0 operational blockers—seven historical plaintext passwords and exposed secrets—remain and prevent public deployment.

## Decision
**P1 technical PASS** for isolated application stability and representative critical workflows, with explicit production/client acceptance gates outstanding. Authorized to proceed to isolated P2 infrastructure development and verification only. No production deployment authorized.
