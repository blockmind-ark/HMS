# HMS P0 API Inventory (static security review)

Generated from 68 Next.js API route source files on 2026-12-08. Static classification only; authenticated role-by-role E2E testing is pending.

| API route | Methods | Auth / role guard detection |
|---|---|---|
| `/api/admin/approvals` | GET,POST | Session and role predicates |
| `/api/admin/audit-logs` | GET | Session and role predicates |
| `/api/admin/biometrics/capture` | POST | Session and role predicates |
| `/api/admin/biometrics/enroll` | POST,DELETE | Session and role predicates |
| `/api/admin/biometrics/identify` | POST | Session and role predicates |
| `/api/admin/biometrics/status` | GET | Session and role predicates |
| `/api/admin/daily-report` | GET | Session and role predicates |
| `/api/admin/doctors/[id]` | GET,PATCH,DELETE | Session and role predicates |
| `/api/admin/doctors/analytics` | GET | Session and role predicates |
| `/api/admin/doctors/attendance` | GET,POST,PATCH,PUT,DELETE | Session and role predicates |
| `/api/admin/doctors/leaves` | GET,POST,PATCH,DELETE | Session and role predicates |
| `/api/admin/doctors/payroll` | GET,POST | Session and role predicates |
| `/api/admin/doctors` | GET,POST | Session and role predicates |
| `/api/admin/export` | GET | Session and role predicates |
| `/api/admin/medicines/[id]` | PATCH | Session and role predicates |
| `/api/admin/medicines/import` | POST | Session and role predicates |
| `/api/admin/medicines` | GET | Session and role predicates |
| `/api/admin/network-security` | GET | Session and role predicates |
| `/api/admin/reports/preview` | GET | Session and role predicates |
| `/api/admin/services/tokens/[id]` | PATCH,DELETE | Session and role predicates |
| `/api/admin/services/tokens` | GET,POST | Session and role predicates |
| `/api/admin/services/ultrasound/[id]` | PATCH,DELETE | Session and role predicates |
| `/api/admin/services/ultrasound` | GET,POST | Session and role predicates |
| `/api/admin/stats` | GET | Session and role predicates |
| `/api/admin/users/[id]` | GET | Session and role predicates |
| `/api/admin/users` | GET,POST,PATCH,DELETE | Session and role predicates |
| `/api/auth/[...nextauth]` | Framework handlers | Special auth / verify separately |
| `/api/auth/biometric-identify` | POST | Special auth / verify separately |
| `/api/biometric/auth-challenge` | POST | Special auth / verify separately |
| `/api/biometric/auth-verify` | POST | Session without explicit role guard |
| `/api/biometric/register-challenge` | POST | Special auth / verify separately |
| `/api/biometric/register-verify` | POST | Session without explicit role guard |
| `/api/doctor/patients/[id]` | GET,POST | Session and role predicates |
| `/api/doctor/patients` | GET | Session and role predicates |
| `/api/doctor/profile` | GET | Session and role predicates |
| `/api/doctors` | GET | Session without explicit role guard |
| `/api/expenditures` | GET,POST | Session and role predicates |
| `/api/inventory/medicines/[id]` | PUT,DELETE | Session and role predicates |
| `/api/inventory/medicines/export` | GET | Session and role predicates |
| `/api/inventory/medicines` | GET,POST | Session and role predicates |
| `/api/inventory/purchases/[id]` | PUT,DELETE | Session and role predicates |
| `/api/inventory/purchases/export` | GET | Session and role predicates |
| `/api/inventory/purchases` | GET,POST | Session and role predicates |
| `/api/pharmacist/accountability/close` | POST | Session and role predicates |
| `/api/pharmacist/accountability` | GET | Session and role predicates |
| `/api/pharmacist/batches` | GET,POST | Session and role predicates |
| `/api/pharmacist/daily-summary` | GET | Session and role predicates |
| `/api/pharmacist/medicines` | GET | Session and role predicates |
| `/api/pharmacist/pos/checkout` | POST | Session and role predicates |
| `/api/pharmacy/returns/lookup-sale` | GET | Session and role predicates |
| `/api/pharmacy/returns` | GET,POST | Session and role predicates |
| `/api/receptionist/accountability/close` | POST | Session and role predicates |
| `/api/receptionist/accountability` | GET | Session and role predicates |
| `/api/receptionist/biometric-verify` | POST | Session and role predicates |
| `/api/receptionist/biometrics/enroll` | POST,DELETE | Session and role predicates |
| `/api/receptionist/biometrics/identify` | POST | Session and role predicates |
| `/api/receptionist/daily-summary` | GET | Session and role predicates |
| `/api/receptionist/drawer-adjustments` | GET,POST | Session and role predicates |
| `/api/receptionist/patients` | GET,POST | Session and role predicates |
| `/api/receptionist/stats` | GET | Session and role predicates |
| `/api/receptionist/tokens` | GET,POST,PATCH | Session and role predicates |
| `/api/receptionist/visits` | GET,POST | Session and role predicates |
| `/api/services/tokens` | GET | Session without explicit role guard |
| `/api/services/ultrasound` | GET | Session without explicit role guard |
| `/api/vendors/[id]` | GET,PUT | Session and role predicates |
| `/api/vendors/payments` | GET,POST | Session and role predicates |
| `/api/vendors/purchase-orders` | GET,POST | Session and role predicates |
| `/api/vendors` | GET,POST | Session and role predicates |

## Review limitations
- Not a substitute for role-by-role authenticated negative tests, resource ownership checks or mutation concurrency tests.
- Biometric legacy WebAuthn endpoints are intentionally unavailable in production pending real authenticator assertion validation.
- Actual production database and runtime were not modified.
