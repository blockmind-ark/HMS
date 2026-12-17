import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const base = process.env.HMS_PHARMACY_QA_E2E_URL ?? "http://127.0.0.1:3197";
const url = new URL(process.env.DATABASE_URL ?? "");
assert.equal(base, "http://127.0.0.1:3197", "Use the clone's loopback application.");
assert.equal(url.pathname, "/hms_pharmacy_qa_test", "Use the dedicated test clone.");
assert.equal(url.username, "hms_pharmacy_qa");
assert.equal(url.searchParams.get("host"), "/tmp/hms-pharmacy-qa");
assert.ok(process.env.HMS_PHARMACY_QA_PASSWORD, "Load the local QA credentials.");
const { chromium } = require(process.env.HMS_PLAYWRIGHT_MODULE ?? "playwright");
const prisma = new PrismaClient();
const run = randomUUID().slice(0, 8);
const prefix = "HMS-PHARMACY-QA-V1";
const newName = `Synthetic Browser Medicine ${run}`;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const future = new Date(today);
future.setUTCFullYear(future.getUTCFullYear() + 2);
const expiry = future.toISOString().slice(0, 10);
const todayUtc = new Date(today);
const expired = new Date(todayUtc.getTime() - 86_400_000);
const statuses = [];

function pass(name) {
  statuses.push(name);
  console.log(`PASS ${name}`);
}

async function json(client, method, path, status, data, headers) {
  const response = await client[method](path, { data, headers, maxRedirects: 0 });
  assert.equal(response.status(), status, `${method.toUpperCase()} ${path} expected ${status}`);
  return response.json();
}

async function inBrowser(role) {
  const context = await browser.newContext({ baseURL: base, viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("dialog", dialog => void dialog.dismiss());
  await page.goto("/login");
  await page.locator("#email").fill(`pharmacy-qa-${role}@example.invalid`);
  await page.locator("#password").fill(process.env.HMS_PHARMACY_QA_PASSWORD);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(`**/${role}`);
  assert.equal((await json(context.request, "get", "/api/auth/session", 200)).user.role, role.toUpperCase());
  return { context, page, api: context.request, errors };
}

async function uiIntake(page, values, status = 200) {
  const form = page.getByRole("dialog");
  await form.waitFor();
  if (values.medicineId) await form.getByLabel("Catalog medicine").selectOption(values.medicineId);
  if (values.itemName) {
    await form.getByLabel("Medicine name", { exact: true }).fill(values.itemName);
    await form.getByLabel("Generic name").fill("QA generic");
    await form.getByLabel("Category").fill("QA formulary");
    await form.getByLabel("Form, potency or specification").fill("QA Test Tablet");
  }
  await form.getByLabel("Batch number").fill(values.batchNo);
  await form.getByLabel("Manufacturing date").fill(today);
  await form.getByLabel("Expiry date").fill(expiry);
  await form.getByLabel("Number of packages").fill(String(values.quantity));
  await form.getByLabel("Cost per package (PKR)").fill("20");
  await form.getByLabel("Selling price per unit (PKR)").fill("35");
  await form.getByLabel("Discount (%)").fill("4");
  await form.getByLabel("Supplier").fill("Synthetic QA supplier");
  const request = page.waitForResponse(response => response.request().method() === "POST" &&
    /\/api\/(inventory\/medicines|pharmacist\/batches)$/.test(new URL(response.url()).pathname));
  await form.getByRole("button", { name: "Submit for approval" }).click();
  const response = await request;
  assert.equal(response.status(), status);
  const result = await response.json();
  assert.equal(result.approvalStatus, "PENDING");
  await form.waitFor({ state: "hidden" });
  return result.medicine;
}

function form(batchNo, fields = {}) {
  return {
    itemName: newName, genericName: "QA generic", category: "QA formulary", itemType: "MEDICINE",
    formPotencySpec: "QA Test Tablet", batchNo, purchaseDate: today, mfgDate: today, expiryDate: expiry,
    pkgPacks: 3, nosPerPack: 1, perPackCost: 20, perUnitSelling: 35, isCredit: true, perOff: 4, threshold: 10,
    ...fields,
  };
}

const receiving = quantity => ({
  physicallyReceived: true, quantityMatches: true, batchAndExpiryVerified: true, purchaseReviewed: true,
  confirmedQuantity: quantity,
});
const decision = (item, fields = {}) => ({
  type: "STOCK", id: item.approvalId, status: "APPROVED", revision: item.revision, receiving: receiving(item.qtyPurchased), ...fields,
});
const submit = (client, body, status = 200, key = randomUUID()) =>
  json(client, "post", "/api/inventory/medicines", status, body, { "Idempotency-Key": key });

async function catalog(client, query) {
  return (await json(client, "get", `/api/pharmacist/medicines?query=${encodeURIComponent(query)}`, 200)).medicines;
}

const browser = await chromium.launch({ executablePath: process.env.HMS_CHROME_BIN ?? "/usr/bin/google-chrome",
  headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  const admin = await inBrowser("admin");
  const pharmacist = await inBrowser("pharmacist");
  const receptionist = await inBrowser("receptionist");
  const doctor = await inBrowser("doctor");
  pass("Browser credentials and isolated sessions for four roles");

  await receptionist.page.getByRole("button", { name: "Patient Directory & History" }).click();
  const receptionistSearch = receptionist.page.getByPlaceholder("Filter by name, phone, or PAT-UID...");
  await receptionistSearch.fill("Muhammad Ahmed");
  await receptionist.page.getByText("Muhammad Ahmed (QA)", { exact: true }).first().waitFor();
  await doctor.page.getByPlaceholder("Search by Name, UID, Phone...").fill("Muhammad Ahmed");
  await doctor.page.getByText("Muhammad Ahmed (QA)", { exact: true }).first().waitFor();
  assert.equal((await json(doctor.api, "get", "/api/doctor/patients?query=HMS-PHARMACY-QA-V1", 200)).count, 10);
  pass("Receptionist patient directory and Doctor assigned patient search");

  const baseline = await catalog(pharmacist.api, prefix);
  if (!process.env.HMS_PHARMACY_QA_E2E_REPEAT) {
    assert.equal(baseline.length, 50);
    assert.equal(baseline.filter(item => item.activeBatch).length, 35);
    assert.equal(baseline.filter(item => item.isLowStock).length, 10);
    assert.equal(baseline.filter(item => item.totalStock === 0).length, 15);
    const approvals = await json(admin.api, "get", "/api/admin/approvals", 200);
    assert.equal(approvals.counts.pendingStock, 7);
    assert.equal(approvals.requests.filter(request => request.status === "REJECTED").length, 3);
    pass("Exact QA distribution, status and POS availability verified via authenticated endpoints");
  }

  await pharmacist.page.goto("/pharmacist/inventory");
  await pharmacist.page.getByRole("button", { name: "Add Medicine Entry" }).click();
  const pending = await uiIntake(pharmacist.page, { itemName: newName, batchNo: `BROWSER-${run}`, quantity: 6 });
  assert.equal(pending.source, "PURCHASE_SHEET");
  assert.equal(pending.stockBatchId, null);
  assert.equal((await catalog(pharmacist.api, newName))[0].activeBatch, null);
  pass("Purchase Sheet browser submission stages a catalog record and keeps pending stock out of POS");

  // Inject a controlled notification write failure after the purchase and approval rows were created.
  await prisma.$executeRaw`CREATE FUNCTION qa_reject_stock_notice() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.message LIKE 'Synthetic Rollback Intake %' THEN RAISE EXCEPTION 'QA transaction failure'; END IF;
      RETURN NEW;
    END
  $$`;
  await prisma.$executeRaw`CREATE TRIGGER qa_reject_stock_notice BEFORE INSERT ON "StockNotification"
    FOR EACH ROW EXECUTE FUNCTION qa_reject_stock_notice()`;
  try {
    await submit(pharmacist.api, form(`ROLLBACK-${run}`, { itemName: `Synthetic Rollback Intake ${run}` }), 500);
    assert.equal(await prisma.medicine.count({ where: { name: `Synthetic Rollback Intake ${run}` } }), 0);
    assert.equal(await prisma.medicineInventory.count({ where: { batchNo: `ROLLBACK-${run}`.toUpperCase() } }), 0);
    assert.equal(await prisma.approvalRequest.count({ where: { details: { contains: `ROLLBACK-${run}`.toUpperCase() } } }), 0);
  } finally {
    await prisma.$executeRaw`DROP TRIGGER qa_reject_stock_notice ON "StockNotification"`;
    await prisma.$executeRaw`DROP FUNCTION qa_reject_stock_notice()`;
  }
  pass("Injected notification failure rolls back the catalog, purchase and approval writes");

  const notices = await json(admin.api, "get", "/api/pharmacy/stock-notifications", 200);
  const message = notices.notifications.find(notification => notification.approvalId === pending.approvalId);
  assert.ok(message && !message.readAt);
  assert.match(message.message, /6 units.*PKR 120.00.*PURCHASE SHEET/);
  await admin.page.reload();
  await admin.page.getByRole("button", { name: /Stock notifications/ }).click();
  await admin.page.getByRole("link", { name: new RegExp(newName) }).click();
  const receipt = admin.page.getByRole("dialog");
  await receipt.getByRole("heading", { name: new RegExp(newName) }).waitFor();
  assert.equal(await receipt.getByRole("button", { name: "Approve & Commit Stock" }).isEnabled(), false);
  const marked = await json(admin.api, "get", "/api/pharmacy/stock-notifications", 200);
  assert.equal(marked.unread, notices.unread - 1);
  assert.ok(marked.notifications.find(notification => notification.id === message.id).readAt);
  const freshAdmin = await inBrowser("admin");
  const afterLogin = await json(freshAdmin.api, "get", "/api/pharmacy/stock-notifications", 200);
  assert.equal(afterLogin.unread, marked.unread);
  assert.ok(afterLogin.notifications.find(notification => notification.id === message.id).readAt);
  await freshAdmin.context.close();
  pass("Admin notification survives page reload, opens the corresponding request and updates unread count");

  await json(pharmacist.api, "post", "/api/admin/approvals", 401, decision(pending));
  await json(doctor.api, "post", "/api/admin/approvals", 401, decision(pending));
  await submit(receptionist.api, form(`DENIED-${run}`), 401);
  await json(admin.api, "post", "/api/admin/approvals", 400, decision(pending, { receiving: undefined }));
  await json(admin.api, "post", "/api/admin/approvals", 409, decision(pending, { receiving: receiving(5) }));
  await json(admin.api, "post", "/api/admin/approvals", 400, decision(pending, { comment: "", status: "REJECTED" }));
  assert.equal((await catalog(pharmacist.api, newName))[0].totalStock, 0);
  pass("Role gates, receiving confirmation and quantity matching enforced server-side");

  for (const label of ["Medicines physically received", "Received quantity matches the request",
    "Batch number and expiry verified", "Purchase details reviewed"]) await receipt.getByLabel(label).check();
  await receipt.getByLabel("Received quantity", { exact: true }).fill("6");
  const approvedResponse = admin.page.waitForResponse(response => response.request().method() === "POST" &&
    new URL(response.url()).pathname === "/api/admin/approvals");
  await receipt.getByRole("button", { name: "Approve & Commit Stock" }).click();
  assert.equal((await approvedResponse).status(), 200);
  await receipt.waitFor({ state: "hidden" });
  const approvedRow = await prisma.medicineInventory.findUniqueOrThrow({ where: { id: pending.id }, include: { stockBatch: true, approval: true } });
  assert.equal(approvedRow.stockBatch.quantity, 6);
  assert.equal(approvedRow.approval.receiving.confirmedQuantity, 6);
  assert.ok(approvedRow.approval.decidedAt && approvedRow.approval.decidedById);
  const repeated = await json(admin.api, "post", "/api/admin/approvals", 200, decision(pending));
  assert.equal(repeated.request.id, pending.approvalId);
  assert.equal((await catalog(pharmacist.api, newName))[0].totalStock, 6);
  pass("Admin browser approval records physical receipt and repeated approval cannot add stock");

  await pharmacist.page.goto("/pharmacist");
  const search = pharmacist.page.getByRole("textbox", { name: "Search stock directory" });
  await search.fill(newName);
  const product = pharmacist.page.getByRole("button", { name: new RegExp(`Add ${newName} to cart`) });
  await product.click();
  const saleResponse = pharmacist.page.waitForResponse(response => response.request().method() === "POST" &&
    new URL(response.url()).pathname === "/api/pharmacist/pos/checkout");
  await pharmacist.page.getByRole("button", { name: /Dispense & Print/ }).click();
  const saleRequest = await saleResponse;
  assert.equal(saleRequest.status(), 200);
  const { sale } = await saleRequest.json();
  assert.equal(sale.items[0].stockBatchId, approvedRow.stockBatchId);
  assert.equal(sale.items[0].unitCost, 20);
  assert.equal(sale.items[0].unitPrice, 33.6);
  assert.equal((await catalog(pharmacist.api, newName))[0].totalStock, 5);
  pass("Browser POS displays newly approved stock and completes discounted sale with batch and cost snapshot");

  await pharmacist.page.goto("/pharmacist");
  const low = baseline.find(item => item.isLowStock && item.name.includes(" 26 "));
  const zero = baseline.find(item => item.name.includes(" 36 ") && !item.totalStock) ??
    baseline.find(item => item.name.includes(" 37 ") && !item.totalStock);
  await pharmacist.page.getByText(/Out of Stock \(/).click();
  await pharmacist.page.getByRole("button", { name: `Add Stock for ${zero.name}` }).click();
  const outRequest = await uiIntake(pharmacist.page, { batchNo: `ZERO-${run}`, quantity: 3 });
  assert.equal(outRequest.medicineId, zero.id);
  assert.equal(outRequest.source, "OUT_OF_STOCK");
  assert.equal((await catalog(pharmacist.api, zero.name))[0].totalStock, 0);
  await json(admin.api, "post", "/api/admin/approvals", 200, decision(outRequest));
  const replenished = (await catalog(pharmacist.api, zero.name))[0];
  assert.equal(replenished.totalStock, 3);
  assert.equal(replenished.isLowStock, true);
  pass("Out of Stock Add Stock retains catalog ID and approval moves the item to Low Stock");

  await pharmacist.page.getByRole("button", { name: /Expand Low Stock/ }).click();
  await pharmacist.page.getByRole("button", { name: new RegExp(low.name) }).click();
  const lowRequest = await uiIntake(pharmacist.page, { batchNo: `LOW-${run}`, quantity: 15 });
  assert.equal(lowRequest.source, "LOW_STOCK");
  assert.equal(lowRequest.medicineId, low.id);
  await json(admin.api, "post", "/api/admin/approvals", 200, decision(lowRequest));
  assert.equal((await catalog(pharmacist.api, low.name))[0].isLowStock, false);
  pass("Low Stock Add Stock retains catalog ID and threshold clears after approval");

  await pharmacist.page.getByRole("button", { name: "Stock & Requests" }).click();
  await pharmacist.page.getByRole("button", { name: "Submit Batch Request" }).click();
  const standalone = await uiIntake(pharmacist.page, { medicineId: pending.medicineId, batchNo: `INTAKE-${run}`, quantity: 3 });
  assert.equal(standalone.source, "STOCK_INTAKE");
  await json(admin.api, "post", "/api/admin/approvals", 200, decision(standalone, { status: "REJECTED", comment: "QA delivery discrepancy" }));
  assert.equal((await catalog(pharmacist.api, newName))[0].totalStock, 5);
  const pharmacistNotices = await json(pharmacist.api, "get", "/api/pharmacy/stock-notifications", 200);
  assert.ok(pharmacistNotices.notifications.some(item => item.approvalId === standalone.approvalId && item.message.includes("QA delivery discrepancy")));
  const corrected = await json(pharmacist.api, "post", `/api/inventory/medicines/${standalone.id}`, 200,
    form(`CORRECTED-${run}`), { "Idempotency-Key": randomUUID() });
  assert.equal(corrected.medicine.correctedFromId, standalone.id);
  assert.equal(corrected.medicine.source, "STOCK_INTAKE");
  await json(pharmacist.api, "delete", `/api/inventory/medicines/${corrected.medicine.id}`, 200, { revision: 0 });
  assert.equal(await prisma.stockBatch.count({ where: { batchNumber: `INTAKE-${run}`.toUpperCase() } }), 0);
  pass("Existing Stock Intake browser submission, rejection, pharmacist notice, correction and audited cancellation");

  const key = randomUUID();
  const data = form(`RESTOCK-${run}`, { itemName: newName.toUpperCase(), genericName: "qa GENERIC" });
  const replays = await Promise.all([submit(pharmacist.api, data, 200, key), submit(pharmacist.api, data, 200, key)]);
  const restock = replays[0].medicine;
  assert.equal(replays[1].medicine.id, restock.id);
  assert.equal(restock.medicineId, pending.medicineId);
  await submit(pharmacist.api, { ...data, pkgPacks: 5 }, 409, key);
  await submit(pharmacist.api, data, 409);
  assert.equal(await prisma.medicine.count({ where: { name: { equals: newName, mode: "insensitive" } } }), 1);
  pass("Purchase Sheet restock matches normalized identity and prevents duplicate or altered key replay");

  const edited = (await json(pharmacist.api, "put", `/api/inventory/medicines/${restock.id}`, 200, {
    ...data, pkgPacks: 4, revision: restock.revision, medicineId: restock.medicineId,
  })).medicine;
  await json(admin.api, "post", "/api/admin/approvals", 409, decision(restock));
  const concurrent = await Promise.all([1, 2, 3].map(() => json(admin.api, "post", "/api/admin/approvals", 200, decision(edited))));
  assert.ok(concurrent.every(item => item.request.status === "APPROVED"));
  const stockAfter = await prisma.stockBatch.findFirstOrThrow({ where: { medicineId: pending.medicineId, batchNumber: data.batchNo.toUpperCase() } });
  assert.equal(stockAfter.quantity, 4);
  assert.equal(await prisma.auditLog.count({ where: { action: "STOCK_APPROVED", details: { contains: restock.approvalId } } }), 1);
  await json(pharmacist.api, "put", `/api/inventory/medicines/${restock.id}`, 409, { ...data, revision: edited.revision });
  await json(pharmacist.api, "delete", `/api/inventory/medicines/${restock.id}`, 409, { revision: edited.revision });
  pass("Pending edits increment revision, stale approval fails, concurrent approvals are idempotent, approved history is immutable");

  const secondReceipt = (await submit(pharmacist.api, { ...data, pkgPacks: 2 })).medicine;
  await json(admin.api, "post", "/api/admin/approvals", 200, decision(secondReceipt));
  assert.equal(await prisma.stockBatch.count({ where: { medicineId: pending.medicineId, batchNumber: data.batchNo.toUpperCase() } }), 1);
  assert.equal((await prisma.stockBatch.findUniqueOrThrow({ where: { id: stockAfter.id } })).quantity, 6);
  const conflict = (await submit(pharmacist.api, { ...data, perPackCost: 25 })).medicine;
  await json(admin.api, "post", "/api/admin/approvals", 409, decision(conflict));
  const conflictDb = await prisma.medicineInventory.findUniqueOrThrow({ where: { id: conflict.id }, include: { approval: true } });
  assert.equal(conflictDb.approval.status, "PENDING");
  assert.equal(conflictDb.stockBatchId, null);
  assert.equal((await prisma.stockBatch.findUniqueOrThrow({ where: { id: stockAfter.id } })).quantity, 6);
  pass("Compatible batch receipt increments one batch; conflicting batch approval rolls back");

  const expiredBatch = await prisma.stockBatch.create({ data: {
    medicineId: pending.medicineId, batchNumber: `EXP-${run}`, quantity: 5, purchasePrice: 20, sellingPrice: 35,
    approvalStatus: "APPROVED", expiryDate: expired,
  } });
  const sell = (batch, quantity, unitPrice) => ({ items: [{
    medicineId: pending.medicineId, batchId: batch.id, itemType: "MEDICINE", quantity, unitPrice,
  }] });
  await json(pharmacist.api, "post", "/api/pharmacist/pos/checkout", 409, sell(expiredBatch, 1, 35));
  const active = (await catalog(pharmacist.api, newName))[0];
  assert.notEqual(active.activeBatch.id, expiredBatch.id);
  const quantity = active.activeBatch.quantity;
  const cart = sell(active.activeBatch, quantity, active.sellingPrice);
  const sales = await Promise.all([1, 2].map(() => pharmacist.api.post("/api/pharmacist/pos/checkout", { data: cart })));
  assert.deepEqual(sales.map(response => response.status()).sort(), [200, 409]);
  assert.equal((await prisma.stockBatch.findUniqueOrThrow({ where: { id: active.activeBatch.id } })).quantity, 0);
  pass("Expired stock excluded from listing and checkout; concurrent sales cannot oversell");

  const returned = await json(pharmacist.api, "post", "/api/pharmacy/returns", 200, {
    saleId: sale.id, reason: "QA ordinary return", items: [{ medicineId: pending.medicineId, quantityReturned: 1, unitPrice: 33.6 }],
  });
  assert.equal(returned.return.status, "PENDING_CLOSING");
  const accountability = await json(pharmacist.api, "get", "/api/pharmacist/accountability", 200);
  assert.ok(accountability.summary);
  const closing = await json(pharmacist.api, "post", "/api/pharmacist/accountability/close", 200, { countedCash: 5000, notes: "QA shift" });
  const shift = await prisma.shiftClosing.findFirstOrThrow({ where: { userId: `${prefix}-PHARMACIST`, status: "PENDING_APPROVAL" }, orderBy: { createdAt: "desc" } });
  const before = await prisma.stockBatch.findUniqueOrThrow({ where: { id: approvedRow.stockBatchId } });
  const accepted = await json(admin.api, "post", "/api/admin/approvals", 200, {
    type: "SHIFT_CLOSING", id: shift.id, status: "APPROVED",
  });
  assert.ok(closing.success);
  assert.ok(accepted.restockedItemsCount >= 1);
  assert.equal((await prisma.stockBatch.findUniqueOrThrow({ where: { id: approvedRow.stockBatchId } })).quantity, before.quantity + 1);
  pass("Return voucher remains pending until daily shift approval restocks the original approved batch");

  const csvName = `Synthetic CSV Medicine ${run}`;
  const csvBody = `Medicine Name,Category,Selling Price,Quantity,Purchase Price,Batch No,Expiry Date\n${csvName},QA Tablet,35,3,20,CSV-${run},${expiry}`;
  for (const portal of [pharmacist, admin]) {
    const upload = await portal.api.post("/api/admin/medicines/import", {
      multipart: { file: { name: "qa-stock.csv", mimeType: "text/csv", buffer: Buffer.from(csvBody) } },
    });
    assert.equal(upload.status(), 200);
  }
  const imported = await prisma.medicineInventory.findMany({
    where: { batchNo: `CSV-${run}`.toUpperCase() }, include: { approval: true },
  });
  assert.equal(imported.length, 1);
  assert.equal(imported[0].source, "CSV_IMPORT");
  assert.equal(imported[0].approval.status, "PENDING");
  assert.equal((await catalog(pharmacist.api, csvName))[0].totalStock, 0);
  pass("CSV import shares receiving and deduplicates resubmitted rows across staff");

  const adjustmentPath = `/api/admin/medicines/${pending.medicineId}`;
  await json(admin.api, "patch", adjustmentPath, 400, { quantity: 50 });
  const adjustmentBatch = await prisma.stockBatch.findUniqueOrThrow({ where: { id: approvedRow.stockBatchId } });
  const adjustment = { adjustment: { batchId: adjustmentBatch.id, observedQuantity: adjustmentBatch.quantity,
    removeUnits: 1, reason: "Synthetic QA disposal" } };
  await json(admin.api, "patch", adjustmentPath, 200, adjustment);
  await json(admin.api, "patch", adjustmentPath, 409, adjustment);
  assert.equal((await prisma.stockBatch.findUniqueOrThrow({ where: { id: approvedRow.stockBatchId } })).quantity, adjustmentBatch.quantity - 1);
  assert.equal((await prisma.medicineInventory.findUniqueOrThrow({ where: { id: pending.id } })).qtyPurchased, 6);
  pass("Admin batch reduction records an adjustment without rewriting the purchase; stale replay is rejected");

  const purchaseReport = await json(pharmacist.api, "get", `/api/inventory/medicines?search=${encodeURIComponent(newName)}`, 200);
  assert.ok(purchaseReport.medicines.some(item => item.id === pending.id && item.approvalStatus === "APPROVED" && item.stockBatchId));
  assert.ok(purchaseReport.medicines.some(item => item.id === standalone.id && item.rejectionReason === "QA delivery discrepancy"));
  assert.ok((await json(admin.api, "get", "/api/admin/reports/preview?type=inventory", 200)).summaryCards.length);
  assert.ok((await json(admin.api, "get", "/api/admin/daily-report", 200)).summary);
  assert.ok([admin, pharmacist, receptionist, doctor].every(portal => portal.errors.length === 0));
  pass("Reports retain purchase links and decisions; inventory and daily reports load; no browser exceptions");
  console.log(`BROWSER AND REAL API SCENARIOS ${statuses.length} passed`);
} catch (error) {
  console.error("FAIL", error?.code ?? error?.name, error?.stack?.split("\n").filter(line => line.includes("pharmacy-stock-intake-e2e.mjs")).join(" "),
    error?.code ? "Database operation failed." : error?.message);
  process.exitCode = 1;
} finally {
  await browser.close();
  await prisma.$disconnect();
}
