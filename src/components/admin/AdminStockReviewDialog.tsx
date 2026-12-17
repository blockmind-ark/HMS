"use client";

import { useRef, useState, type FormEvent } from "react";
import { StockRequestDetails, useStockRequest } from "../pharmacy/StockRequestDetails";
import { IntakeFields, intakeInputClass } from "../pharmacy/IntakeFields";
import { fieldsFromSnapshot, type IntakeFields as FieldValues } from "@/lib/pharmacy/intake-fields";
import type { StockIntakeHistory } from "@/lib/pharmacy/intake-history";

export type StockReviewMode = "preview" | "edit" | "approve" | "reject";
const confirmations = [
  ["physicallyReceived", "Medicines physically received"],
  ["quantityMatches", "Received quantity matches the request"],
  ["batchAndExpiryVerified", "Batch number and expiry verified"],
  ["purchaseReviewed", "Purchase details reviewed"],
] as const;
const primary = "rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white disabled:opacity-40";
const secondary = "rounded-xl border px-4 py-2 font-bold disabled:opacity-40";

export function AdminStockReviewDialog({ id, initialMode, onClose, onChanged }: {
  id: string;
  initialMode: StockReviewMode;
  onClose: () => void;
  onChanged: (message: string, finalized: boolean) => void;
}) {
  const { request, setRequest, error } = useStockRequest(id);
  const [mode, setMode] = useState(initialMode);
  const [busy, setBusy] = useState(false);
  const [revisionError, setRevisionError] = useState("");
  const submitting = useRef(false);

  async function send(input: Record<string, unknown>, method: "PATCH" | "POST", notice: string) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setRevisionError("");
    try {
      const response = await fetch("/api/admin/approvals", {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "STOCK", id, revision: request?.revision, ...input }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save the stock request.");
      if (method === "PATCH") {
        setMode("preview");
        const updated = await fetch(`/api/pharmacy/stock-requests/${encodeURIComponent(id)}`).then(res => res.json());
        if (!updated.request) throw new Error("Changes saved. Reopen the request to reload its latest revision.");
        setRequest(updated.request);
      }
      onChanged(notice, method === "POST");
    } catch (error) {
      setRevisionError(error instanceof Error ? error.message : "Unable to save the stock request.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="receiving-title" className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
      <header className="sticky top-0 z-10 flex justify-between bg-slate-900 p-4 text-white">
        <h2 id="receiving-title" className="text-sm font-bold">{request?.details.medicineName ?? "Stock intake"}{request && ` · ${request.status}`}</h2>
        <button type="button" disabled={busy} onClick={onClose}>Close</button>
      </header>
      <div className="space-y-4 p-5 text-xs">
        {!request && !error && <p role="status">Loading request…</p>}
        {(error || revisionError) && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{error || revisionError}</p>}
        {request?.status === "PENDING" && <nav aria-label="Stock request actions" className="flex flex-wrap gap-2">
          {([["preview", "Preview"], ["edit", "Edit"], ["approve", "Approve"], ["reject", "Reject"]] as const).map(([value, label]) =>
            <button type="button" key={value} disabled={busy || (value === "edit" && !request.purchaseId)}
              aria-pressed={mode === value} onClick={() => setMode(value)}
              className={`${secondary} ${mode === value ? "bg-emerald-50 text-emerald-900" : ""}`}>{label}</button>)}
        </nav>}
        {request && (mode === "preview" || request.status !== "PENDING")
          ? <StockRequestDetails request={request} />
          : request && <StockReviewForm key={`${request.revision}-${mode}`} request={request} mode={mode} busy={busy} send={send} />}
      </div>
    </section>
  </div>;
}

function StockReviewForm({ request, mode, busy, send }: {
  request: StockIntakeHistory;
  mode: StockReviewMode;
  busy: boolean;
  send: (input: Record<string, unknown>, method: "PATCH" | "POST", notice: string) => Promise<void>;
}) {
  const [values, setValues] = useState(() => fieldsFromSnapshot(request.details));
  const [correctedQuantity, setCorrectedQuantity] = useState(String(request.details.quantity ?? ""));
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState("");
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [confirmedQuantity, setConfirmedQuantity] = useState("");
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const editing = mode === "edit";
  const original = fieldsFromSnapshot(request.details);
  const changedFields = (Object.keys(values) as (keyof FieldValues)[]).filter(key => values[key] !== original[key]);
  const quantityChanged = Number(correctedQuantity) !== Number(request.details.quantity);
  const dirty = changedFields.length > 0 || quantityChanged;
  const materialChange = quantityChanged || changedFields.some(key => key !== "reason");
  const adjustmentReason = reason.trim() || (!materialChange ? "Admin updated purchase note during stock review." : "");
  const finalQuantity = editing ? Number(correctedQuantity) : request.details.quantity;
  const ready = Number(confirmedQuantity) > 0 && Number(confirmedQuantity) === finalQuantity && confirmations.every(([key]) => checks[key]);

  function update(newValues: FieldValues) {
    if (values.pkgPacks !== newValues.pkgPacks || values.nosPerPack !== newValues.nosPerPack) {
      setCorrectedQuantity(String(Number(newValues.pkgPacks) * Number(newValues.nosPerPack)));
    }
    setConfirmedQuantity("");
    setChecks({});
    setValues(newValues);
    setValidationError("");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const saving = editing && submitter?.value === "save";
    setValidationError("");
    if (saving && !dirty) return;
    if (editing && dirty && !adjustmentReason) {
      setValidationError("Enter an adjustment reason for the changed purchase or stock details, then save or approve.");
      reasonInput.current?.focus();
      return;
    }
    const corrections = {
      batchNo: values.batchNo, mfgDate: values.mfgDate, expiryDate: values.expiryDate, purchaseDate: values.purchaseDate,
      pkgPacks: values.pkgPacks, nosPerPack: values.nosPerPack, perPackCost: values.perPackCost, perUnitSelling: values.perUnitSelling,
      perOff: values.perOff, supplierName: values.supplierName, isCredit: values.isCredit,
      reason: values.reason, receivedQuantity: Number(correctedQuantity),
      ...(request.canEditCatalog ? {
        itemName: values.itemName, genericName: values.genericName, category: values.category, itemType: values.itemType,
        formPotencySpec: values.formPotencySpec, dosageForm: values.dosageForm, strength: values.strength,
        specification: values.specification, threshold: values.threshold,
      } : {}),
    };
    if (mode === "reject" && decisionNote.trim()) {
      void send({ status: "REJECTED", comment: decisionNote }, "POST", "Stock request rejected.");
    } else if (saving) {
      void send({ corrections, adjustmentReason }, "PATCH", "Stock corrections saved.");
    } else if (ready) {
      void send({ status: "APPROVED", comment: decisionNote.trim() || undefined,
        receiving: { ...checks, confirmedQuantity: Number(confirmedQuantity) },
        ...(editing && dirty ? { corrections, adjustmentReason } : {}),
      }, "POST", editing ? "Stock request approved with corrections." : "Stock request approved.");
    }
  }

  return <div className="space-y-4">
    {!editing && <details className="rounded-lg border p-3"><summary className="cursor-pointer font-bold">Purchase details and history</summary>
      <div className="mt-3"><StockRequestDetails request={request} /></div>
    </details>}
    <form className="space-y-4" onSubmit={submit}>
      {validationError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{validationError}</p>}
      {editing && <>
        <p className="rounded-lg bg-slate-100 p-3"><strong>{request.details.medicineName}</strong> · {request.currentStock} available
          {!request.canEditCatalog && " · Catalog information is read-only"}
        </p>
        <IntakeFields values={values} onChange={update} catalogEditable={request.canEditCatalog}
          specification={request.canEditCatalog ? (values.dosageForm ? "structured" : "combined") : "hidden"}
          showThreshold={request.canEditCatalog} disabled={busy} />
        <div className="grid gap-3 rounded-xl bg-emerald-50 p-3 sm:grid-cols-2">
          <label className="space-y-1 font-bold">Corrected received quantity
            <input className={intakeInputClass} type="number" min="1" max={Number(values.pkgPacks) * Number(values.nosPerPack) || undefined}
              step="1" required value={correctedQuantity} onChange={event => {
                setCorrectedQuantity(event.target.value);
                setConfirmedQuantity("");
                setChecks({});
              }} disabled={busy} />
          </label>
          <p className="self-end py-2">Verified purchase cost · PKR {Number(values.nosPerPack) > 0
            ? (Number(correctedQuantity) * Number(values.perPackCost) / Number(values.nosPerPack)).toFixed(2) : "—"}</p>
        </div>
        <label className="block font-bold">Adjustment reason
          <textarea ref={reasonInput} maxLength={500} rows={2} className={intakeInputClass} value={reason} onChange={event => { setReason(event.target.value); setValidationError(""); }} disabled={busy} />
          <span className="mt-1 block font-normal text-slate-600">Required for changes to purchase or stock details. A purchase-note-only change is audited automatically.</span>
        </label>
      </>}
      {mode !== "reject" && <>
        <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3" disabled={busy}>
          <legend className="px-1 font-bold">Physical receiving confirmation</legend>
          <p className="text-slate-600">Quantity to verify · {finalQuantity || "—"}. Required only for approval, not for saving corrections.</p>
          {confirmations.map(([key, label]) => <label key={key} className="flex items-center gap-2">
            <input type="checkbox" checked={Boolean(checks[key])} onChange={event => setChecks({ ...checks, [key]: event.target.checked })} />{label}
          </label>)}
          <label className="flex items-center gap-2">Received quantity
            <input type="number" min="1" step="1" className="w-28 rounded-lg border p-1.5" value={confirmedQuantity}
              onChange={event => setConfirmedQuantity(event.target.value)} />
          </label>
        </fieldset>
      </>}
      <label className="block font-bold">{mode === "reject" ? "Rejection reason" : "Decision note"}
        <textarea rows={2} maxLength={500} required={mode === "reject"} className={intakeInputClass} value={decisionNote}
          onChange={event => setDecisionNote(event.target.value)} disabled={busy} />
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        {mode === "reject" ? <button type="submit" className="rounded-xl bg-rose-700 px-4 py-2 font-bold text-white disabled:opacity-40"
          disabled={busy || !decisionNote.trim()}>Reject request</button> : <>
          {editing && <button type="submit" value="save" formNoValidate className={secondary} disabled={busy || !dirty}>Save Changes</button>}
          {!editing && <button type="button" className={secondary} disabled={busy}
            onClick={() => void send({ status: "CANCELLED", comment: decisionNote.trim() || undefined }, "POST", "Stock request cancelled.")}>Cancel request</button>}
          <button type="submit" value="approve" className={primary} disabled={busy || !ready}>
            {editing && dirty ? "Save Changes & Approve" : "Approve & Commit Stock"}
          </button>
        </>}
      </div>
    </form>
  </div>;
}
