import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.HMS_PLAYWRIGHT_MODULE ?? "playwright");
const ownerSmoke = process.argv.includes("--owner-smoke");
const base = ownerSmoke ? "http://127.0.0.1:3198" : "http://127.0.0.1:3199";
const prefix = "HMS-PHARMACY-QA-V1";
const passcode = process.env.HMS_PHARMACY_QA_PASSWORD;
assert.ok(passcode, "Load the private QA credentials.");
const run = randomUUID().slice(0, 8).toUpperCase();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const future = new Date(today);
future.setUTCFullYear(future.getUTCFullYear() + 2);
const expiry = future.toISOString().slice(0, 10);
const passed = [];

function pass(label) {
  passed.push(label);
  console.log(`PASS ${label}`);
}

async function api(context, method, path, status, data, headers) {
  const response = await context.request[method](path, { data, headers, maxRedirects: 0 });
  const result = await response.json().catch(() => ({}));
  assert.equal(response.status(), status, `${method.toUpperCase()} ${path}${result.error ? ` · ${result.error}` : ""}`);
  return result;
}

function auditCount(id, event) {
  assert.match(id, /^[a-z0-9-]+$/i);
  assert.equal(event, "STOCK_REQUEST_ADMIN_EDITED");
  return Number(execFileSync("docker", [
    "exec", "hms-pharmacy-docker-qa-db-1", "psql", "-X", "-At", "-U", "hms_pharmacy_qa",
    "-d", "hms_pharmacy_qa_v2_e2e", "-c",
    `SELECT count(*) FROM "AuditLog" WHERE action='${event}' AND details::jsonb->>'approvalId'='${id}'`,
  ], { encoding: "utf8" }).trim());
}

async function login(browser, role) {
  const context = await browser.newContext({ baseURL: base, viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("dialog", dialog => void dialog.dismiss());
  await page.goto("/login");
  await page.locator("#email").fill(`pharmacy-qa-${role}@example.invalid`);
  await page.locator("#password").fill(passcode);
  await page.locator("button[type=submit]").click();
  await page.waitForURL(`**/${role}`);
  assert.equal((await api(context, "get", "/api/auth/session", 200)).user.role, role.toUpperCase());
  return { context, page, errors };
}

const receipt = quantity => ({ physicallyReceived: true, quantityMatches: true, batchAndExpiryVerified: true,
  purchaseReviewed: true, confirmedQuantity: quantity });
const decision = (id, revision, quantity, fields = {}) => ({ type: "STOCK", id, revision, status: "APPROVED",
  receiving: receipt(quantity), ...fields });
const details = async (context, id) => (await api(context, "get", `/api/pharmacy/stock-requests/${id}`, 200)).request;
const catalog = async (context, query) => (await api(context, "get", `/api/pharmacist/medicines?query=${encodeURIComponent(query)}`, 200)).medicines;

async function completeForm(dialog, values) {
  await dialog.getByLabel("Batch number", { exact: true }).fill(values.batch);
  await dialog.getByLabel("Manufacturing date").fill(today);
  await dialog.getByLabel("Expiry date").fill(expiry);
  await dialog.getByLabel("Number of packages").fill(String(values.packages ?? 2));
  await dialog.getByLabel("Units per package").fill(String(values.units ?? 3));
  await dialog.getByLabel("Cost per package (PKR)").fill("60");
  await dialog.getByLabel("Selling price per unit (PKR)").fill("35");
  await dialog.getByLabel("Supplier").fill("V2 synthetic supplier");
  await dialog.getByLabel("Purchase payment").selectOption("credit");
}

async function submitIntake(page, dialog, pathname = "/api/pharmacist/batches", button = "Submit for approval") {
  const done = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === pathname);
  await dialog.getByRole("button", { name: button, exact: true }).click();
  const response = await done;
  const result = await response.json();
  assert.equal(response.status(), 200, result.error);
  assert.equal(result.medicine.approvalStatus, "PENDING");
  await dialog.waitFor({ state: "hidden" });
  return result.medicine;
}

async function confirmReceipt(dialog, quantity) {
  for (const text of ["Medicines physically received", "Received quantity matches the request",
    "Batch number and expiry verified", "Purchase details reviewed"]) await dialog.getByLabel(text).check();
  await dialog.getByLabel("Received quantity", { exact: true }).fill(String(quantity));
}

async function openStockIntake(page) {
  await page.getByRole("button", { name: "Stock & Requests" }).click();
  await page.getByRole("button", { name: "Submit Batch Request" }).click();
  const dialog = page.getByRole("dialog", { name: "Pharmacy Stock Intake" });
  await dialog.waitFor();
  return dialog;
}

async function main(browser) {
  const health = await fetch(`${base}/api/health/ready`);
  assert.equal(health.status, 200);
  const [admin, pharmacist, receptionist, doctor] = await Promise.all(
    ["admin", "pharmacist", "receptionist", "doctor"].map(role => login(browser, role)));
  pass("Docker health and authenticated Chromium logins for all four existing QA accounts");

  const baseline = await catalog(pharmacist.context, prefix);
  assert.equal(baseline.length, 50);
  assert.equal(baseline.filter(item => item.activeBatch).length, 35);
  assert.equal(baseline.filter(item => item.isLowStock).length, 10);
  assert.equal(baseline.filter(item => item.totalStock === 0).length, 15);
  const queues = await api(admin.context, "get", "/api/admin/approvals", 200);
  assert.equal(queues.counts.pendingStock, Number(process.env.HMS_QA_BASELINE_PENDING ?? 7));
  assert.equal(queues.requests.filter(item => item.status === "REJECTED").length, 3);
  await receptionist.page.getByRole("button", { name: "Patient Directory & History" }).click();
  await receptionist.page.getByPlaceholder("Filter by name, phone, or PAT-UID...").fill("Muhammad Ahmed");
  await receptionist.page.getByText("Muhammad Ahmed (QA)", { exact: true }).first().waitFor();
  await doctor.page.getByPlaceholder("Search by Name, UID, Phone...").fill("Muhammad Ahmed");
  await doctor.page.getByText("Muhammad Ahmed (QA)", { exact: true }).first().waitFor();
  assert.equal((await api(doctor.context, "get", "/api/doctor/patients?query=HMS-PHARMACY-QA-V1", 200)).count, 10);
  pass("Existing patient, medicine and approval scenarios preserved");
  if (ownerSmoke) return;

  const existing = baseline.find(item => item.name.includes(" 01 "));
  let modal = await openStockIntake(pharmacist.page);
  assert.equal(await modal.getByRole("tab", { name: "Update Existing Stock" }).getAttribute("aria-selected"), "true");
  await modal.getByLabel("Search medicines").fill(existing.genericName);
  await modal.getByLabel("Catalog medicine").selectOption(existing.id);
  await modal.getByText(existing.name, { exact: true }).waitFor();
  await modal.getByText(`${existing.totalStock} available`, { exact: true }).waitFor();
  assert.equal(await modal.getByRole("textbox", { name: "Form, potency or specification" }).inputValue(), existing.formPotencySpec);
  await completeForm(modal, { batch: `V2-RESTOCK-${run}`, packages: 3, units: 1 });
  const restock = await submitIntake(pharmacist.page, modal);
  assert.equal(restock.medicineId, existing.id);
  assert.equal((await catalog(pharmacist.context, existing.name))[0].totalStock, existing.totalStock);
  pass("Existing Stock tab searches, prefills catalog and availability, and submits without changing sellable stock");

  modal = await openStockIntake(pharmacist.page);
  const newTab = modal.getByRole("tab", { name: "Add New Medicine" });
  await newTab.click();
  assert.equal(await newTab.getAttribute("aria-selected"), "true");
  const originalName = `V2 Synthetic Intake ${run}`;
  const revisedName = `V2 Verified Intake ${run}`;
  await modal.getByLabel("Medicine name", { exact: true }).fill(originalName);
  await modal.getByLabel("Generic name").fill("Synthetic QA ingredient");
  await modal.getByLabel("Category").fill("Synthetic QA");
  await modal.getByRole("textbox", { name: "Form", exact: true }).fill("Tablet");
  await modal.getByLabel("Strength or potency").fill("10 mg");
  await modal.getByLabel("Specification", { exact: true }).fill("Test prescription pack");
  await completeForm(modal, { batch: `V2-NEW-${run}` });
  const created = await submitIntake(pharmacist.page, modal);
  assert.equal(created.qtyPurchased, 6);
  assert.equal((await catalog(pharmacist.context, originalName))[0].activeBatch, null);
  const approvalList = await api(admin.context, "get", "/api/admin/approvals", 200);
  assert.ok(approvalList.requests.some(item => item.id === created.approvalId && item.status === "PENDING"));
  const notices = await api(admin.context, "get", "/api/pharmacy/stock-notifications", 200);
  assert.ok(notices.notifications.some(item => item.approvalId === created.approvalId && item.message.includes(originalName)));
  await api(pharmacist.context, "post", "/api/pharmacist/batches", 409, {
    intent: "NEW", source: "STOCK_INTAKE", itemName: originalName.toLowerCase(), genericName: "synthetic QA ingredient",
    category: "Synthetic QA", itemType: "MEDICINE", dosageForm: "Tablet", strength: "10mg", specification: "Test prescription pack",
    batchNo: `V2-DUP-${run}`, purchaseDate: today, expiryDate: expiry, pkgPacks: 1, nosPerPack: 1,
    perPackCost: 20, perUnitSelling: 35, isCredit: true,
  }, { "Idempotency-Key": randomUUID() });
  pass("Add New Medicine tab creates staging, a pending request and persistent Admin notification");

  await admin.page.getByRole("button", { name: /Stock notifications/ }).click();
  await admin.page.getByRole("link", { name: new RegExp(originalName) }).click();
  let review = admin.page.getByRole("dialog");
  await review.getByRole("heading", { name: new RegExp(originalName) }).waitFor();
  await review.getByText("V2 synthetic supplier", { exact: true }).first().waitFor();
  await review.getByText("10 mg", { exact: true }).first().waitFor();
  await review.getByText("Credit", { exact: true }).first().waitFor();
  await review.getByRole("heading", { name: "Revision history" }).waitFor();
  const actions = review.getByRole("navigation", { name: "Stock request actions" });
  await actions.getByRole("button", { name: "Edit", exact: true }).click();
  await review.getByLabel("Medicine name", { exact: true }).fill(revisedName);
  await review.getByLabel("Batch number", { exact: true }).fill(`V2-RECEIVED-${run}`);
  await review.getByLabel("Cost per package (PKR)").fill("90");
  await review.getByLabel("Selling price per unit (PKR)").fill("41");
  await review.getByLabel("Discount (%)").fill("5");
  await review.getByLabel("Supplier").fill("Verified QA supplier");
  await review.getByLabel("Corrected received quantity").fill("5");
  await review.getByLabel("Adjustment reason").fill("Physical count and supplier invoice verification");
  const approve = review.getByRole("button", { name: "Save Changes & Approve" });
  assert.equal(await approve.isEnabled(), false);
  const patch = { id: created.approvalId, revision: 0, corrections: { receivedQuantity: 5 }, adjustmentReason: "QA correction" };
  await api(pharmacist.context, "patch", "/api/admin/approvals", 401, patch);
  await api(doctor.context, "post", "/api/admin/approvals", 401, decision(created.approvalId, 0, 6));
  await api(admin.context, "patch", "/api/admin/approvals", 400, { ...patch, adjustmentReason: " " });
  await api(admin.context, "post", "/api/admin/approvals", 400, decision(created.approvalId, 0, 5, { ...patch, receiving: undefined }));
  await api(admin.context, "post", "/api/admin/approvals", 409, decision(created.approvalId, 0, 6, patch));
  assert.equal((await details(admin.context, created.approvalId)).revision, 0);
  assert.equal(auditCount(created.approvalId, "STOCK_REQUEST_ADMIN_EDITED"), 0);
  pass("Admin preview and correction UI, role checks, required adjustment reason and atomic rollback without valid receiving");

  await confirmReceipt(review, 5);
  const finalDecision = admin.page.waitForResponse(response => response.request().method() === "POST" &&
    new URL(response.url()).pathname === "/api/admin/approvals");
  await approve.click();
  const finalResponse = await finalDecision;
  assert.equal(finalResponse.status(), 200, (await finalResponse.json()).error);
  await review.waitFor({ state: "hidden" });
  const replayPayload = finalResponse.request().postDataJSON();
  await api(admin.context, "post", "/api/admin/approvals", 200, replayPayload);
  await api(admin.context, "post", "/api/admin/approvals", 409, {
    ...replayPayload, corrections: { ...replayPayload.corrections, receivedQuantity: 4 },
  });
  const final = await details(admin.context, created.approvalId);
  assert.equal(final.status, "APPROVED");
  assert.equal(final.original.medicineName, originalName);
  assert.equal(final.original.quantity, 6);
  assert.equal(final.details.medicineName, revisedName);
  assert.equal(final.details.quantity, 5);
  assert.equal(final.details.totalCost, 150);
  assert.equal(final.receiving.confirmedQuantity, 5);
  assert.equal(final.revisions.length, 2);
  assert.equal(final.revisions[1].action, "ADMIN_EDIT");
  assert.equal(final.revisions[1].reason, "Physical count and supplier invoice verification");
  assert.ok(final.revisions[1].actor.name && final.revisions[1].createdAt);
  assert.equal(final.revisions[1].before.supplierName, "V2 synthetic supplier");
  assert.equal(final.revisions[1].after.supplierName, "Verified QA supplier");
  assert.equal(auditCount(created.approvalId, "STOCK_REQUEST_ADMIN_EDITED"), 1);
  const product = (await catalog(pharmacist.context, revisedName))[0];
  assert.equal(product.id, created.medicineId);
  assert.equal(product.totalStock, 5);
  assert.equal(product.sellingPrice, 38.95);
  assert.equal(product.activeBatch.batchNumber, `V2-RECEIVED-${run}`);
  assert.equal(product.activeBatch.purchasePrice, 30);
  const purchases = await api(pharmacist.context, "get", `/api/inventory/medicines?search=${encodeURIComponent(revisedName)}`, 200);
  assert.equal(purchases.medicines[0].qtyPurchased, 5);
  assert.equal(purchases.medicines[0].totalCost, 150);
  assert.ok(purchases.medicines[0].stockBatchId);
  const correctionsNotice = await api(pharmacist.context, "get", "/api/pharmacy/stock-notifications", 200);
  assert.ok(correctionsNotice.notifications.some(item => item.approvalId === created.approvalId && item.message.includes("approved with Admin corrections")));
  pass("Save Changes & Approve synchronizes corrected catalog, purchase and stock, with original values, audit and pharmacist notice");

  await pharmacist.page.goto("/pharmacist");
  await pharmacist.page.getByRole("textbox", { name: "Search stock directory" }).fill(revisedName);
  await pharmacist.page.getByRole("button", { name: new RegExp(`Add ${revisedName} to cart`) }).click();
  const sale = pharmacist.page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/api/pharmacist/pos/checkout"));
  await pharmacist.page.getByRole("button", { name: /Dispense & Print/ }).click();
  const sold = await sale;
  assert.equal(sold.status(), 200);
  assert.equal((await sold.json()).sale.items[0].unitCost, 30);
  assert.equal((await catalog(pharmacist.context, revisedName))[0].totalStock, 4);
  pass("Corrected medicine appears in real browser POS with expected price and deducts a sale");

  await api(admin.context, "patch", "/api/admin/approvals", 409, { id: restock.approvalId, revision: 0,
    corrections: { itemName: "Mismatched shared catalog" }, adjustmentReason: "QA identity guard" });
  const [edit, approveRestock] = await Promise.all([
    admin.context.request.patch("/api/admin/approvals", { data: { id: restock.approvalId, revision: 0,
      corrections: { perUnitSelling: 37 }, adjustmentReason: "QA concurrent edit" } }),
    admin.context.request.post("/api/admin/approvals", { data: decision(restock.approvalId, 0, 3) }),
  ]);
  assert.deepEqual([edit.status(), approveRestock.status()].sort(), [200, 409]);
  const afterRace = await details(admin.context, restock.approvalId);
  if (afterRace.status === "PENDING") await api(admin.context, "post", "/api/admin/approvals", 200, decision(restock.approvalId, 1, 3));
  const accepted = await details(admin.context, restock.approvalId);
  await api(admin.context, "post", "/api/admin/approvals", 200, decision(restock.approvalId, accepted.revision, 3));
  await api(admin.context, "patch", "/api/admin/approvals", 409, patch);
  await api(pharmacist.context, "post", `/api/inventory/medicines/${restock.id}`, 409, {
    medicineId: restock.medicineId, batchNo: `V2-RESTOCK-${run}`, purchaseDate: today, expiryDate: expiry,
    pkgPacks: 3, nosPerPack: 1, perPackCost: 20, perUnitSelling: 35, isCredit: true,
  }, { "Idempotency-Key": randomUUID() });
  assert.equal((await catalog(pharmacist.context, existing.name))[0].totalStock, existing.totalStock + 3);
  pass("Existing catalog is protected, concurrent edit and approval conflict safely, replay adds no stock and approved requests cannot resubmit");

  const seededPending = queues.requests.find(item => item.status === "PENDING");
  const seededRejected = queues.requests.find(item => item.status === "REJECTED");
  await admin.page.goto(`/admin?stockApproval=${seededPending.id}`);
  review = admin.page.getByRole("dialog");
  await review.getByRole("navigation", { name: "Stock request actions" }).getByRole("button", { name: "Reject", exact: true }).click();
  assert.equal(await review.getByRole("button", { name: "Reject request" }).isEnabled(), false);
  await api(admin.context, "post", "/api/admin/approvals", 400, { id: seededPending.id, revision: seededPending.revision, status: "REJECTED" });
  await review.getByRole("textbox", { name: "Rejection reason" }).fill("V2 QA invoice discrepancy");
  const rejectCall = admin.page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/api/admin/approvals"));
  await review.getByRole("button", { name: "Reject request" }).click();
  assert.equal((await rejectCall).status(), 200);
  await review.waitFor({ state: "hidden" });

  const rejected = await details(pharmacist.context, seededPending.id);
  assert.equal(rejected.comment, "V2 QA invoice discrepancy");
  assert.ok(rejected.decidedAt && rejected.decidedBy.name);
  assert.equal((await catalog(pharmacist.context, rejected.details.medicineName))[0].totalStock, 0);
  await pharmacist.page.goto("/pharmacist");
  await pharmacist.page.getByRole("button", { name: /Stock notifications/ }).click();
  await pharmacist.page.getByRole("link", { name: /V2 QA invoice discrepancy/ }).click();
  const requestDetails = pharmacist.page.getByRole("dialog");
  await requestDetails.getByText("V2 QA invoice discrepancy", { exact: false }).first().waitFor();
  await requestDetails.getByRole("button", { name: "Close" }).click();
  await pharmacist.page.getByRole("button", { name: "Rejected requests", exact: true }).click();
  const seedDetails = await details(pharmacist.context, seededRejected.id);
  const filter = pharmacist.page.getByPlaceholder("Search medicines, forms, batch numbers...");
  await filter.fill(seedDetails.details.medicineName);
  await filter.press("Enter");
  await pharmacist.page.getByRole("button", { name: "Edit Request", exact: true }).filter({ visible: true }).first().click();
  modal = pharmacist.page.getByRole("dialog");
  await modal.getByText(seedDetails.comment).waitFor();
  assert.equal(await modal.getByLabel("Batch number", { exact: true }).inputValue(), seedDetails.details.batchNumber);
  await modal.getByLabel("Batch number", { exact: true }).fill(`V2-RESUBMIT-${run}`);
  const replacement = await submitIntake(pharmacist.page, modal, `/api/inventory/medicines/${seedDetails.purchaseId}`, "Resubmit for Approval");
  const prior = await details(pharmacist.context, seededRejected.id);
  const successor = await details(admin.context, replacement.approvalId);
  assert.equal(prior.status, "REJECTED");
  assert.equal(prior.successor.id, replacement.approvalId);
  assert.equal(successor.status, "PENDING");
  assert.equal(successor.previousRequests[0].comment, seedDetails.comment);
  assert.equal(successor.resubmissionCount, 1);
  const newNotices = await api(admin.context, "get", "/api/pharmacy/stock-notifications", 200);
  assert.ok(newNotices.notifications.some(item => item.approvalId === replacement.approvalId));
  await api(pharmacist.context, "post", `/api/inventory/medicines/${seedDetails.purchaseId}`, 409, {
    batchNo: `V2-OTHER-${run}`, purchaseDate: today, expiryDate: expiry, pkgPacks: 2, nosPerPack: 1, perPackCost: 20,
    perUnitSelling: 35, isCredit: true,
  }, { "Idempotency-Key": randomUUID() });
  assert.equal((await catalog(pharmacist.context, seedDetails.details.medicineName))[0].totalStock, 0);
  pass("Required rejection reason, pharmacist notice and rejected section, prefilled resubmission, historical linkage and duplicate prevention");

  await pharmacist.page.goto("/pharmacist");
  const out = baseline.find(item => item.name.includes(" 36 "));
  await pharmacist.page.getByText(/Out of Stock \(/).click();
  await pharmacist.page.getByRole("button", { name: `Add Stock for ${out.name}` }).click();
  modal = pharmacist.page.getByRole("dialog");
  await completeForm(modal, { batch: `V2-ZERO-${run}`, packages: 3, units: 1 });
  const zeroRestock = await submitIntake(pharmacist.page, modal);
  assert.equal((await catalog(pharmacist.context, out.name))[0].totalStock, 0);
  await api(admin.context, "post", "/api/admin/approvals", 200, decision(zeroRestock.approvalId, 0, 3));
  assert.equal((await catalog(pharmacist.context, out.name))[0].isLowStock, true);

  const low = baseline.find(item => item.name.includes(" 26 "));
  await pharmacist.page.getByRole("button", { name: /Expand Low Stock/ }).click();
  await pharmacist.page.getByRole("button", { name: `Add Stock for ${low.name}` }).click();
  modal = pharmacist.page.getByRole("dialog");
  await completeForm(modal, { batch: `V2-LOW-${run}`, packages: 15, units: 1 });
  const lowRestock = await submitIntake(pharmacist.page, modal);
  await api(admin.context, "post", "/api/admin/approvals", 200, decision(lowRestock.approvalId, 0, 15));
  assert.equal((await catalog(pharmacist.context, low.name))[0].isLowStock, false);
  assert.ok([admin, pharmacist, receptionist, doctor].every(portal => portal.errors.length === 0));
  pass("Low and Out of Stock pages use centralized intake and synchronize after approval");
}

const browser = await chromium.launch({ executablePath: process.env.HMS_CHROME_BIN ?? "/usr/bin/google-chrome",
  headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
try {
  await main(browser);
  console.log(`DOCKER ${ownerSmoke ? "OWNER SMOKE" : "V2 CHROMIUM AND API"} ${passed.length} passed`);
} catch (error) {
  console.error(error?.name, error?.message, error?.stack?.split("\n").filter(line => line.includes("pharmacy-stock-intake-v2-e2e.mjs")).join("\n"));
  process.exitCode = 1;
} finally {
  await browser.close();
}
