# HMS pharmacy stock intake V2

Branch `security/hms-p0-hardening` · 16 December 2026

## Completed workflow

- **Pharmacist stock intake.** The modal has **Update Existing Stock** and **Add New Medicine** tabs. Existing stock uses a searchable catalog selector and displays the selected identity, specification and available units. New products include form, strength and specification. Both actions submit through the same stock-intake service used by the Purchase Sheet, Low Stock and Out of Stock.
- **Admin review.** Pharmacy Stock Intake has **Preview**, **Edit**, **Approve** and **Reject** for pending requests. The preview includes the submitted fields, current stock, original submission, revisions, prior rejection decisions and receiving information. Admin can save a pending correction or choose **Save Changes & Approve** in one receiving transaction.
- **Corrections.** Batch, dates, package and received quantities, costs, selling price, discount, supplier, payment and notes can be corrected. An exclusively staged new medicine can also be corrected before release. Existing or shared catalog identity is read-only during receiving. Partial packages use the corrected received quantity multiplied by the acquisition cost per unit. Added units require the corresponding package figures.
- **Receiving and concurrency.** The server requires all four confirmations and an exact match to the final received quantity. A request revision gates changes. A changed approval, completed request, catalog conflict or incompatible existing batch aborts the transaction. Successful replays return the existing decision. Pending receipts contribute zero sellable units.
- **Rejection and resubmission.** The existing Purchase Sheet has a **Rejected requests** view, details, reason and **Edit Request**. The form opens the previous Pharmacist submission and shows the rejection reason. **Resubmit for Approval** creates one linked successor, retains the previous decision and history, and generates a new Admin notice. Approved requests remain final.
- **Notifications.** Admin submission notices open the exact request. Pharmacist notices for rejections and approvals with Admin corrections open the corresponding Purchase Sheet record.

## API, database and audit

- `POST /api/pharmacist/batches` accepts explicit `EXISTING` and `NEW` modes for the tabbed modal. Catalog IDs are required for existing items. New mode rejects matching catalog identities, including combined and structured form labels that differ only in spacing or separators.
- `GET /api/pharmacy/stock-requests/[id]` provides revision snapshots, earlier decisions, current available stock and receiving data to the submitter or an authorized Admin.
- `PATCH /api/admin/approvals` saves a pending correction at the expected revision. `POST /api/admin/approvals` can apply corrections and approve in the same transaction. Material corrections require a reason and are only applied by Admin.
- The additive `20261216_pharmacy_stock_intake_v2_revisions` migration creates `StockIntakeRevision` with a unique approval/revision key and foreign keys to the approval and actor. It has no data rewrite. Original and updated snapshots, actor, timestamp and justification are retained. Admin edits also write `STOCK_REQUEST_ADMIN_EDITED` to the existing audit log in the same transaction. Historic V1 edits remain readable from the earlier audit events. Legacy requests with a stock batch and no linked purchase still support review and final decisions. Their purchase corrections require reconciliation.
- Stock activation uses the corrected values in the linked purchase, batch and catalog when appropriate. Reporting and valuation read the resulting records. Existing sale and receipt history is retained. New batch pricing applies to its own stock.

### Modified files

| Area | Files |
| --- | --- |
| Services | `src/lib/pharmacy/stock-intake.ts`, `intake-fields.ts`, `intake-history.ts` |
| API | `src/app/api/admin/approvals/route.ts`, `src/app/api/pharmacy/stock-requests/[id]/route.ts` |
| Pharmacy UI | `src/app/pharmacist/page.tsx`, `src/components/pharmacy/StockIntakeForm.tsx`, `IntakeFields.tsx`, `StockRequestDetails.tsx`, `StockNotifications.tsx`, `src/components/inventory/MedicinePurchaseSheetView.tsx` |
| Admin UI | `src/components/admin/ApprovalsManagementView.tsx`, `AdminStockReviewDialog.tsx` |
| Database | `prisma/schema.prisma`, `prisma/migrations/20261216_pharmacy_stock_intake_v2_revisions/migration.sql` |
| QA | `deploy/qa/Dockerfile`, `scripts/pharmacy-qa-dataset.ts`, `tests/pharmacy-stock-intake-v2-e2e.mjs`, existing QA Compose at `/tmp/hms-docker-qa-20261216/compose.yaml` |

## Owner acceptance

[Sign in to Docker QA](http://127.0.0.1:3198/login) from the workstation. Use the existing password set as `HMS_PHARMACY_QA_PASSWORD` in the owner-only file `/tmp/hms-pharmacy-qa/credentials.env`.

| Role | QA account |
| --- | --- |
| Pharmacist | `pharmacy-qa-pharmacist@example.invalid` |
| Admin | `pharmacy-qa-admin@example.invalid` |
| Receptionist | `pharmacy-qa-receptionist@example.invalid` |
| Doctor | `pharmacy-qa-doctor@example.invalid` |

1. Sign in as Pharmacist. Select **Stock & Requests** → **Submit Batch Request**. In **Update Existing Stock**, search by medicine or generic name and select a result. Verify the catalog details and available units. Enter the purchase fields, then submit. The submitted units remain pending.
2. Reopen Stock Intake. Select **Add New Medicine** and enter a unique synthetic medicine, its form and strength, batch, quantities, dates, cost, price and payment. Submit and confirm that the item has zero available units in POS.
3. In a separate Admin browser session, use **Stock notifications** or **Approvals Center** → **Pharmacy Stock Intake**. Select **Preview** to see the submitted fields, available quantity and revision history. Select **Edit**, enter the corrected quantity or price, and enter an adjustment reason.
4. Verify that the approval action stays disabled until receipt, quantity, batch/expiry and purchase review are confirmed and the exact corrected quantity is entered. Select **Save Changes & Approve**. Review the original submission and Admin correction from the decision history.
5. Back in the Pharmacist portal, open the correction notification and check the purchase record. Find the approved item in POS. Sell one unit and verify the updated available quantity.
6. Reject another pending request as Admin and enter the reason. As Pharmacist, open the rejection notification or **Stock & Requests** → **Rejected requests**. Select **View Details**, then **Edit Request**. Review the original values and reason, correct the request, and select **Resubmit for Approval**. Verify that the original remains rejected and the linked successor appears in the Admin queue.
7. In the Receptionist patient directory and Doctor patient roster, search for **Muhammad Ahmed (QA)** to confirm the original patient data and Doctor assignment.

## Docker deployment and database integrity

| Item | Verified result |
| --- | --- |
| Application image | `hms/pharmacy-qa:20261216-v2-162129` |
| Image ID | `sha256:40cfedca240326c20f8206df2ffd815932817b90e17cf0b651c5bc1f6298f096` |
| Application container | `hms-pharmacy-docker-qa-app-1`, healthy, published on `127.0.0.1:3198` |
| PostgreSQL container | `hms-pharmacy-docker-qa-db-1`, PostgreSQL 16.15, healthy |
| Database volume | `hms-pharmacy-docker-qa_qa_db`. Container identity and mounted volume matched before and after rollout. |
| Migration | Applied to the isolated Docker test database, then to the existing Docker QA database. Prisma reports all six migrations applied and zero schema drift. |
| Running checks | Login HTTP 200, DB-backed readiness HTTP 200, and authenticated owner smoke passed for Admin, Pharmacist, Receptionist and Doctor. |

The existing QA Compose file now points at the new image and its build context. The app alone was recreated with Compose dependency handling disabled. The previous QA Compose file and pre-upgrade database dump are in the owner-only directory `/tmp/hms-pharmacy-qa-v2`. For a QA rollback, restore that Compose file to its original location and recreate only the app from the previous image. The additive schema and business records can remain in place. [Docker Compose service recreation](https://docs.docker.com/compose/how-tos/production/)

### Preserved owner QA data

| Record or scenario | Before and after V2 |
| --- | ---: |
| Synthetic patients | 10 |
| QA catalog medicines | 50 |
| Existing QA user accounts | 4 |
| Normal stocked medicine scenarios | 25 |
| Positive low-stock medicine scenarios | 10 |
| Dedicated out-of-stock scenarios | 5 |
| All zero-stock medicines | 15 |
| POS-available medicines | 35 |
| Pending approvals | 4 |
| Rejected approvals | 3 |
| Existing purchase rows | 47 |
| Existing stock batches | 36 |

Three of the seven original pending fixtures had already been cancelled in Docker before V2 started. V2 preserved those decisions and the four remaining pending requests. Row-level aggregate fingerprints matched before and after for patients, medicines, users, purchases, batches and approvals. The four account credentials remained the same.

Mutating browser and regression scenarios ran against the restored Docker database `hms_pharmacy_qa_v2_e2e`. Its final counts were 12 patients, 52 medicines, 9 users, 52 approvals, 52 purchases and 41 batches, including synthetic records used in P0, P1 and V2 checks. The temporary test application was stopped after verification. The owner database received no test fixtures.

## Test results

| Coverage | Result |
| --- | --- |
| Acceptance 1–5 | **Passed.** Chromium opened both tabs and submitted a catalog restock and new medicine with the expected fields. |
| Acceptance 6–8 | **Passed.** The Admin notification persisted, opened the correct request, and exposed the complete purchase preview. |
| Acceptance 9–14 | **Passed.** Admin changes appeared in the current revision, original values stayed available, and the audit recorded the actor and reason. Missing or mismatched receiving confirmation rolled back the correction. Corrected stock and pricing appeared in POS. |
| Acceptance 15–23 | **Passed.** Pending and rejected stock contributed zero sellable units. Rejection, notification, prefilled resubmission and the link to earlier rejection history worked in Docker Chromium. |
| Acceptance 24–26 | **Passed.** Matching catalog identities and duplicate successors were rejected. Concurrent edit and approval allowed one winner. Approval replay added no stock, and approved requests could not be resubmitted. |
| Acceptance 27–29 | **Passed.** Out of Stock and Low Stock changed after approval, a real browser POS sale deducted stock, and the API denied unauthorized approval and Admin-edit attempts. |
| Acceptance 30–31 | **Passed.** Existing automated suites, four-role security and financial regressions passed. Authenticated patient searches and database fingerprints confirmed preservation. |
| New Docker Chromium/API suite | **10/10 grouped scenarios passed** on the versioned image and the disposable database. The same image passed both read-only owner smoke groups on port 3198. |
| Existing regressions | **20/20** unit and configuration checks, **21/21** authenticated security checks, **58/58** financial and clinical checks. The authenticated suites ran in the disposable Docker app with connection guards pointed at the disposable database. |
| Prisma, TypeScript, build | **Passed.** Prisma validated the schema and regenerated Client. Standalone TypeScript validation and the Next.js production build passed. |
| Focused ESLint | **Passed** on the new or extended stock intake modules, Admin review dialog and QA seeder. |
| Repository-wide ESLint | **Failed.** Direct ESLint reported 401 errors and 243 warnings across the repository. The existing `npm run lint` script also fails because `next lint` was removed in Next.js 16. |

The first migration helper image had inaccessible dependency directories for its non-root runtime. The image recipe now copies those files with the runtime user's ownership. The first browser run also encountered an ambiguous batch field selector. The final Docker tests used the corrected selector and passed.

## Final status

- **Completed** the V2 workflow, Docker QA migration, app recreation, owner smoke, and data preservation verification.
- **Failed** repository-wide ESLint. Stock-intake-focused linting passed.
- **Outside this release** legacy purchase corrections for requests without a linked purchase require reconciliation. Automated coverage used Chromium and the isolated QA PostgreSQL configuration.
- **Not executed** production migrations and Vercel deployment. Production acceptance remains a separate owner decision.
