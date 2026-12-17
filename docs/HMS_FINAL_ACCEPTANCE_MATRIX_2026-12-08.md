# HMS — Final Acceptance Matrix
**Prepared:** 2026-12-08. **Goal:** distinguish verified isolated workflows from real clinic acceptance.

| Area | Acceptance scenario | Current evidence | Status |
|---|---|---|---|
| Admin | Login, user management, doctor roster, payroll, disabled doctor historical records | P1 synthetic E2E and browser suite 58/58 + 16/16 reported; current P0 unit pass | PREVIOUSLY VERIFIED |
| Receptionist | Patient creation, visits, invoice numbers and cash closing | P1 58/58 synthetic E2E reported | PREVIOUSLY VERIFIED |
| Doctor | Linked patient IDOR, notes, disable/reassignment | P1 IDOR and clinical tests reported | PREVIOUSLY VERIFIED |
| Pharmacy | Cart pricing, concurrent stock decrement, sales and returns | P1 synthetic concurrent tests reported | PREVIOUSLY VERIFIED |
| Password security | New-only reveal, hash, reset/session revocation | Current P0 unit PASS; historical 21 authenticated P0 E2E | PARTIAL CURRENT REVALIDATION |
| Existing user migration | Drop plaintext column without deleting users | Fresh synthetic backup + restore and idempotent migration PASS | PASS (ISOLATED) |
| Printing: Receptionist | 80mm receipt paper, logo, invoice totals, page breaks, margins | ThermalReceiptModal/print CSS present; no physical printer connected | PENDING PHYSICAL TEST |
| Printing: Pharmacy | Sale and return receipts, multi-item print, browser scaling | ThermalReceiptModal and ThermalReturnReceiptModal present; no printer test | PENDING PHYSICAL TEST |
| Printing: Doctor | Prescription/medical note print layout; no clipped clinical text | `window.print()` and print stylesheet present | PENDING PHYSICAL TEST |
| Printing: Admin | Payroll payslip and reports | Print pages and button present | PENDING PHYSICAL TEST |
| LAN | Three to four clinic PCs access service with stable URL | Previous localhost smoke only; target LAN PCs not connected for test | PENDING PHYSICAL TEST |
| Admin isolation | Admin allowed from host/approved VPN; other clients 403 | Previous local Caddy TLS denial test; real host still listening all interfaces on 3000 | PENDING REAL-EDGE TEST |
| HTTPS/TLS | Real trusted certificate, secure cookies, reconnect after restart | Local internal-CA Caddy test previously passed | PENDING HOST/DOMAIN |
| Backup restore | Restore from encrypted backup to separate DB and reconcile key tables | P1/P2 tests previously passed; current isolated legacy migration backup restore pass | VERIFIED ISOLATED |
| Client UAT | Authorized clinic team signs off all critical workflows | No client sign-off supplied | PENDING |
| Biometric | Physical fingerprint enrollment and verification | Excluded from initial deployment | DEFERRED |

## Suggested physical acceptance protocol
- On the actual clinic network, identify server IP, three or four client PCs, printer models, OS, trusted root CA and site-specific browser policies.
- Configure a client-approved LAN hostname and appropriate HTTPS certificate-trust mechanism before testing sign-in.
- Test Receptionist print sample, Pharmacy mult-item sale/return, Doctor prescription and Admin payroll, including 80mm and A4 printer selections as applicable.
- Test disconnected/reconnected Ethernet/Wi-Fi, reboot recovery, patient privacy when switching accounts and explicitly forbidden Admin access from non-host PC.
- Record tester, timestamp, expected/actual outcome, screenshot/print artifact location (without patient data), defect severity and sign-off.
- No real patient or financial data inserted by this acceptance preparation task.

## Current conclusion
Functional development evidence is positive, but **physical clinic acceptance and public/LAN production go/no-go remain pending**. Do not label real printer, LAN, real TLS or client UAT tests as PASSED.
