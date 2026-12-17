# HMS pharmacy stock intake implementation

Branch `security/hms-p0-hardening` · 16 December 2026

## Scope and implementation

The Purchase Sheet previously saved purchases independently of POS stock. Editing an existing row could overwrite an approved batch or create approved stock directly. The batch intake endpoint wrote the catalog, batch, approval and audit in separate operations. The Admin approval API accepted changes to the submitted quantity and did not require a physical receipt. CSV import also created approved inventory directly. POS listed expired approved batches, and the inventory report valued only its preview rows.

| Area | Result |
| --- | --- |
| Intake | The Purchase Sheet, Low Stock, Out of Stock, batch intake and medicine CSV import use `src/lib/pharmacy/stock-intake.ts`. Each request creates a purchase, pending approval, Admin notices and an audit event in one transaction. A linked purchase serves as the pending stock record. |
| Catalog identity | Existing catalog selections use the medicine ID. New products use a unique normalized identity built from medicine name, generic name, item type and form/potency/specification. Matching legacy products without identity metadata require an explicit catalog selection. |
| Receiving | The existing Admin Approvals Center displays the submitted purchase, staff member, dates, source and available stock. Approval requires four confirmations and the exact received quantity. Changes after review invalidate the displayed revision. Rejection requires a reason and creates a persistent pharmacist notice. |
| Purchase lifecycle | Submitters can edit or cancel their own pending purchases. Corrections to a rejected purchase create a new linked request. The original decision and purchase are retained. Approved and independent historical rows are protected from replacement or deletion via the Purchase Sheet API. |
| Stock synchronization | Approval atomically activates live stock and links the purchase. A compatible repeat receipt increments the existing batch. Conflicting dates, pricing or duplicate historical batches require reconciliation. The Admin Catalog can record a reasoned, batch-specific reduction using the observed quantity. Increases are received through intake. |
| POS and reporting | Sellable quantities use approved, positive, unexpired batches. Batch selection is earliest expiry first with deterministic tie-breaking. Checkout retains pricing and discount validation, snapshots the batch and unit cost on the sale, and guards the stock decrement. Inventory valuation uses the full sellable population. The Purchase Sheet export includes approval, decision and linked batch references. |
| Notifications and history | Per-user in-app notifications have a persistent unread marker. Admin links open the corresponding stock request in the existing Approval Center. Pharmacist decision notices open the Purchase Sheet. The stock request, purchase and decision audit records remain traceable. |

### Files and APIs

- `src/lib/pharmacy/{stock-intake,availability,intake-response,stock-session}.ts` contains transactional intake, shared stock eligibility, response serialization and portal access checks.
- `src/app/api/inventory/medicines/route.ts`, `[id]/route.ts` and `export/route.ts` handle submission, pending changes, cancellation, corrections and status-aware export. New submissions accept an `Idempotency-Key` request header. Updates and decisions use a numeric request revision.
- `src/app/api/pharmacist/{batches,medicines,daily-summary,pos/checkout}/route.ts` provides the four workflow entry points through the Purchase Sheet and batch APIs, live quantities, stock alerts, batch tracking and checkout.
- `src/app/api/admin/{approvals,medicines,medicines/[id],medicines/import,stats,reports/preview,export,daily-report}/route.ts` handles receiving, guarded adjustments, imports and reporting. `src/app/api/pharmacy/{returns,stock-notifications}/route.ts` handles approved batch linkage for returns and persistent notices.
- `src/app/admin/page.tsx`, `src/app/pharmacist/{page.tsx,inventory/page.tsx}`, `src/components/admin/{ApprovalsManagementView,AdminMedicineCatalogManagementView,MedicineCsvImportModal}.tsx`, `src/components/inventory/MedicinePurchaseSheetView.tsx` and `src/components/pharmacy/{StockIntakeForm,StockNotifications}.tsx` provide portal integration.
- `prisma/schema.prisma`, `prisma/migrations/20261216_unified_pharmacy_stock_intake/migration.sql` and `prisma/migrations/20261216_unified_pharmacy_stock_intake_sales_snapshot/migration.sql` add optional purchase, approval, batch and correction relations, approval metadata, catalog identity, notifications, sale cost snapshots and indexes.
- `scripts/pharmacy-qa-dataset.ts`, `scripts/reconcile-pharmacy-history.sql`, `tests/pharmacy-stock-intake-e2e.mjs` and `tests/performance-safe.test.cjs` cover fixtures, reconciliation and verification.

### Transactions and security

Intake writers and Admin stock adjustments share a PostgreSQL transaction-scoped advisory lock. Each waiting transaction reads committed state after taking the lock. Database uniqueness protects catalog identities, intake keys, correction lineage and recipient notifications. Replaying a successful decision returns the existing result. A different decision, stale revision, conflicting batch or failed notification write aborts the transaction. POS checkout retains its independent sale-number lock and uses a conditional decrement that verifies available quantity, approval, expiry and pricing.

Existing credential handling, database-backed login rate limiting, session revocation and role checks remain in place. Shared Purchase Sheet and stock notification routes enforce the existing LAN portal policy for the authenticated role. Admin price and threshold updates do not rewrite purchase records. New sales store acquisition cost at time of sale. Older sales continue using the existing historical cost fallback. Vendor purchase orders, balances and payments remain in their existing accounting workflow. Purchase totals include approved and historical entries and the sheet retains pending, rejected and cancelled rows for tracking.

### Migrations and reconciliation

Prisma 5.22.0 validated the schema and regenerated the client. PostgreSQL 16 accepted all five migrations on the isolated QA environment. Prisma found no drift between the migrated schema and the datamodel.

A separate upgrade database started from the three pre-feature migrations and contained five historical purchases, three catalog records, four batches and one historical sale line. The two new migrations preserved all five unlinked purchases, seven approved units, eight pending units and the historical sale line. The dry run classified one possible approved batch match, one possible pending batch match, one orphan, one catalog-only match and one ambiguous match. It also flagged one duplicate catalog group and one duplicate batch group. The script runs in a read-only repeatable-read transaction and rolls it back. These are synthetic upgrade findings. Existing production records require an authorized dry run against a read-only connection or separately controlled production snapshot before reconciliation.

## Owner QA environment

[Sign in to local QA](http://127.0.0.1:3196/login) from the workspace host. The environment uses an isolated PostgreSQL database and a standalone build. Automated browser tests use a separate clone on port 3197. QA endpoints are loopback-only.

Use the local QA password set in `/tmp/hms-pharmacy-qa/credentials.env`. The file has owner-only permissions and the credentials are not included in this report.

| Role | Account | Portal |
| --- | --- | --- |
| Pharmacist | `pharmacy-qa-pharmacist@example.invalid` | [Pharmacy POS](http://127.0.0.1:3196/pharmacist) · [Purchase Sheet](http://127.0.0.1:3196/pharmacist/inventory) |
| Admin | `pharmacy-qa-admin@example.invalid` | [Admin Portal](http://127.0.0.1:3196/admin) |
| Receptionist | `pharmacy-qa-receptionist@example.invalid` | [Patient Directory](http://127.0.0.1:3196/receptionist) |
| Doctor | `pharmacy-qa-doctor@example.invalid` | [Doctor Portal](http://127.0.0.1:3196/doctor) |

### Starting dataset

| Scenario | Verified count |
| --- | ---: |
| Synthetic patients with assigned Doctor visits | 10 |
| Distinct QA catalog medicines | 50 |
| Normal approved sellable stock | 25 |
| Positive Low Stock at or below threshold | 10 |
| Dedicated Out of Stock restock fixtures | 5 |
| Actual zero-stock list, including pending and rejected medicines | 15 |
| Pending purchase approvals | 7 |
| Rejected purchase approvals | 3 |
| Available for POS sale | 35 |

The dataset identifier is `HMS-PHARMACY-QA-V1`. Patient names are marked QA and their contact values are deliberately non-routable. The Patient model has no address field. No CNIC, biometric or real patient data was seeded. Prices, catalog strength labels and quantities are fictional. Running the seeder twice produced the same counts and purchase links. The five catalog-only restock fixtures start at zero with no prior purchase. The other 45 entries use the intake service and have linked approval records.

To verify the baseline locally, source `/tmp/hms-pharmacy-qa/local-env.sh` and run `node_modules/.bin/ts-node scripts/pharmacy-qa-dataset.ts verify`. Use `inspect` after acceptance testing changes the counts. To remove the fixture records, run the same command with `cleanup`. It requires the dedicated local QA target and dataset ID. It removes only the identified seed records and preserves audit history and users. Existing sales or other dependent records cause the cleanup transaction to fail and roll back.

### Owner acceptance steps

1. Sign in as Pharmacist. Open the Purchase Sheet, select **Add Medicine Entry**, and enter a new synthetic medicine. Fill in the product information, batch, expiry, purchase date, package quantity, cost, price and payment method. Select **Submit for approval**. The row shows **Pending**. Search for the medicine in POS and verify that its available stock is zero.
2. In the Purchase Sheet, submit a new batch for an existing medicine by choosing it from **Catalog medicine**. Verify that the catalog ID and medicine details are reused.
3. Open **Pharmacy POS**, expand **Low Stock Alert**, and select **Add Stock** for a medicine in the `26–35` fixture range. Verify that the form keeps the selected item's details. Submit enough units to bring it above its threshold. After receipt approval, verify that it leaves Low Stock.
4. Open **Out of Stock** and choose **Add Stock** for fixture `36`. Submit a quantity of 3. Verify that the item remains in Out of Stock until approval. After approval, verify that it moves to Low Stock with 3 sellable units.
5. Sign in as Admin in a second browser context. Open **Stock notifications** and select the alert. Alternatively, open **Approvals Center** → **Pharmacy Stock Intake** and select **Review stock intake**. Check the four receipt confirmations and type the exact quantity. Select **Approve & Commit Stock**. To exercise rejection, enter a reason and select **Reject**. The Pharmacist receives a decision notice and can correct and resubmit a rejected purchase.
6. Return to the Pharmacist's POS, search for the approved medicine, and verify the sellable quantity and price. Add one unit and select **Dispense & Print**. Verify the receipt and confirm that the stock quantity decreased by one.
7. Sign in as Receptionist and search for **Muhammad Ahmed** in **Patient Directory & History**. Sign in as Doctor and search for the same synthetic patient in the assigned patient roster.

## Deployment and rollback

1. Obtain owner approval for the production migration and Vercel deployment. Capture a recovery point and verify the current migration status and exact database target. Run the read-only historical reconciliation and review ambiguous rows with the inventory owner. Never backfill approved stock from the purchase ledger alone.
2. Rehearse production deployment against a dedicated Neon branch or isolated database with representative records. Use the direct TLS endpoint as `DATABASE_URL` for Prisma 5.22 migration commands. Use the established pooled TLS endpoint for the serverless application. Verify the required transaction and lock behavior against that actual Neon configuration.
3. Coordinate an intake and stock-writing maintenance window to prevent old and new writers from overlapping. Apply the five-migration history with `prisma migrate deploy`, verify `prisma migrate status`, generate the production client and deploy the built application to the authorized Vercel project. The repository declares `sin1`, the Vercel Singapore region. [Vercel function regions](https://vercel.com/docs/regions) [Neon Prisma migration branch example](https://neon.com/blog/prisma-day-talk)
4. Verify authenticated stock, notification, receipt and checkout behavior before reopening intake. Do not seed the live database without separate explicit authorization.
5. If a release must be rolled back, suspend pharmacy writes first. Leave the additive schema and business records in place. The old code paths can bypass receiving, so keep pharmacy writes suspended if temporarily serving the prior application. Prefer a forward fix for post-release issues. Use the pre-release recovery branch only after the owner reviews the effect on transactions recorded after the recovery point.


## Verification results

| Check | Result |
| --- | --- |
| Pharmacy Chromium and real API suite | **20/20 passed** on the final standalone build and fresh local database clone. Logged in through the real UI as Pharmacist, Admin, Receptionist and Doctor. |
| Workflow and atomicity | Purchase Sheet new and existing products, Low and Out of Stock restocking, stock intake, CSV duplicate detection, purchase linkage, notification persistence across browser sessions, receipt requirements, rejection, correction, cancellation, revision conflict, repeated and concurrent approval, and an injected database write failure all passed. |
| POS, sales and financial controls | Expired, pending and rejected quantities excluded. Price, discount, cost snapshot, checkout decrement, concurrent oversell rejection, approved batch adjustment, returns on approved daily closing, full stock valuation and report availability verified. |
| Existing automated test files | **20/20 passed** across the P0 security, P0 production configuration and performance-safe suites. |
| Database-backed login and LAN enforcement | Correct credentials were blocked after five failed logins in separate sessions. Time expiry allowed successful login and cleared the database bucket. A disallowed localhost host header returned HTTP 403. |
| Existing authenticated P0 regression | **21/21 passed** on the local test clone. Covered all four roles, cross-role access, password reset, role-change revocation and explicit session revocation. |
| Existing P1 financial and clinical regression | **58/58 passed** on the local test clone with synthetic inputs and its database guard pointed to the test listener. Covered invoice concurrency, sale-linked returns, doctor scoping, surgical purchases and accountability approvals. |
| TypeScript and build | Standalone TypeScript validation and the Next.js 16.5.1 production build passed. The owner login endpoint returned HTTP 200. |
| Database and dataset | PostgreSQL 16 clean install and populated-schema upgrade passed. All five migrations are applied and Prisma reports no drift. The seed ran twice with identical counts. Scoped cleanup and reseed passed in the disposable clone. |
| ESLint | New pharmacy application and seed modules passed direct ESLint validation using the matching Next.js config. Repository-wide ESLint failed with **402 errors and 243 warnings**. The repository's `npm run lint` command also failed because Next.js 16 no longer provides `next lint`. The full lint findings include existing `any` usage and React Hooks rules across the application. |
| Live infrastructure | The cloud profile checks passed locally. Live Vercel deployment, live Neon TLS and pooled transactions, production reconciliation, real biometric hardware and public QA hosting were not executed. |

The first browser runs found a broken Receptionist test selector, a notification history issue after a message was read, and a case-sensitive assertion on batch numbers. The notification list now preserves chronological history and provides older pages. The selectors and batch assertion were corrected. The separate login throttling harness also corrected its URL decoding before the passing rerun. The final browser run passed every scenario. QA exercised real Chromium sessions on the workspace host. Other browser engines were outside this run.

## Phase status

| Phase | Status | Evidence or remaining work |
| --- | --- | --- |
| 1. Existing codebase audit | COMPLETED | Reviewed the branch, working tree, documentation, migrations, portal actions, financial reports and existing tests. Checked for active development processes before editing. |
| 2. Centralized stock intake | COMPLETED | Shared service, validated purchase fields, idempotency, linked pending purchases and atomic audit writes. |
| 3. Admin notification and approval center | COMPLETED | Persistent recipient notifications, unread state and authenticated receiving review in the existing Approval Center. |
| 4. Approval and stock synchronization | COMPLETED | Atomic receipt, batch reuse, traceability, reports, POS quantities and concurrent approval tests. |
| 5. Low Stock and Out of Stock | COMPLETED | Both Add Stock flows and status transitions verified through the browser and APIs. |
| 6. Rejection, editing and deletion | COMPLETED | Ownership, revision checks, rejection reasons, resubmission, cancellation and approved-record protections verified. |
| 7. Pharmacy POS | COMPLETED | Sellable stock, expiry, FEFO, pricing, sales, returns and accountability verified locally. |
| 8. Database migration and reconciliation | PARTIALLY COMPLETED | Local migration and synthetic historical upgrade passed. Production historical findings await an isolated snapshot or authorized read-only run. |
| 9. Dummy QA dataset | COMPLETED | Owner QA dataset seeded and verified with the requested distribution. Cleanup and reseed tested in the clone. |
| 10. UI integration | COMPLETED | Purchase statuses, receiving confirmations and POS availability verified in authenticated Chromium sessions. |
| 11. Security and regressions | PARTIALLY COMPLETED | Local RBAC, hashing, session revocation, LAN enforcement, cloud configuration and regression coverage verified. Actual Neon/Vercel connection and deployment controls remain unverified. |
| 12. Automated and browser E2E | COMPLETED | Final browser and API suite passed 20 scenarios. Existing authenticated P0 and P1 runs passed 21 and 58 checks. |
| 13. Build and deployment readiness | PARTIALLY COMPLETED | Local owner QA and production build are available. Repository-wide lint findings remain. Hosted QA and live environment validation require a dedicated hosting/database target. |

Production migration, seed and deployment remain pending separate owner authorization. The production database and live deployment were outside the execution.
