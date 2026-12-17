# HMS — P1 Functional Test Matrix
**Date:** 2026-12-08
**Test fixture:** isolated PostgreSQL 16 port 55440, generated accounts and synthetic records; no live patient data.

| Feature | Scenario | Expected | Verified result | Status |
|---|---|---|---|---|
| All roles | Account login and portal access | Correct role route | Four roles authenticated and routes HTTP 200 | PASS |
| All roles | Real Chrome desktop/mobile rendering | Usable portal, no runtime exceptions | 16/16 smoke checks; mobile scroll width 390 px | PASS |
| Reception | Five concurrent invoice requests | Unique numbers, consistent records | Five HTTP 200; five unique numbers | PASS |
| Reception | Fee discount greater than fee | Reject | HTTP 400 | PASS |
| Pharmacy | Concurrent sale of 4 units against 5 stock | One sale, no negative stock | HTTP 200 + 409; final stock 1 | PASS |
| Pharmacy | Duplicate batch lines and excess discounts | Reject | HTTP 400 | PASS |
| Pharmacy | Inflated refund price | Reject | HTTP 400 | PASS |
| Pharmacy | Legitimate return and excessive repeat return | Accept 1; block oversubscription | HTTP 200 + 400 | PASS |
| Doctor | Unlinked account tries to enumerate patients | Deny | HTTP 403 | PASS |
| Doctor | Foreign patient dossier and clinical note attempt | Deny | HTTP 404 | PASS |
| Doctor | Assigned visit clinical notes | Save | HTTP 200; persisted | PASS |
| Admin | Doctor disabled from active roster | Not selectable | HTTP 200; removed from active list | PASS |
| Admin | Disabled doctor attendance | Deny but preserve history | HTTP 409; historical attendance exists | PASS |
| Admin | Delete doctor with attendance history | Deny | HTTP 409 | PASS |
| Admin | Doctor payroll and finalized payroll edit | Save draft, lock PAID | HTTP 200 / 409 | PASS |
| Pharmacy/Admin | Inventory purchase create/update/delete | Correct CRUD | HTTP 200 | PASS |
| Reception/Pharmacy | Shift close submitted | Pending approval | HTTP 200 | PASS |
| Admin | Reject, resubmit, approve reception shift | Correct statuses | HTTP 200 | PASS |
| Admin | Repeat shift approval | Reject | HTTP 409 | PASS |
| Pharmacy | Return restock on approved closing | Exactly once | Stock 1 -> 2; repeat did not increment | PASS |
| Data integrity | Forced transaction error | Full rollback | No extra patient | PASS |
| Recovery | PostgreSQL backup into fresh database | Identical key record counts | Eight tables compared | PASS |
| Recovery | Isolated application restart | Successful login, persisted DB | HTTP 200 and invoice count retained | PASS |
| Performance | 25 authenticated patient-search GETs | No severe local regression | p50 8ms, p95 11ms (small sample) | PASS (sample) |
| P0 operational | Clean original plaintext password column | Approval and migration required | Existing running DB untouched | PENDING APPROVAL |
| Release infrastructure | HTTPS real domain/TLS and host firewall | Verified separately in P2 | Not yet deployed | PENDING |
| Client UAT | Live printer, multi-PC LAN, final clinical workflows | End-user acceptance | Not executed with client devices | PENDING |
| Biometric | Physical scanner | Excluded initial release | Production setting disabled | DEFERRED |

**Overall:** P1 technical test gate PASS on scoped isolated test evidence; this table does not certify live clinical deployment or substitute for client UAT.
