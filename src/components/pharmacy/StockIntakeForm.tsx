"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Package, X } from "lucide-react";
import { pharmacyDate } from "@/lib/pharmacy/availability";
import type { IntakeCatalogItem, IntakeFields as FieldValues } from "@/lib/pharmacy/intake-fields";
import type { StockSource } from "@/lib/pharmacy/stock-intake";
import { IntakeFields, intakeInputClass } from "./IntakeFields";

export type { IntakeCatalogItem } from "@/lib/pharmacy/intake-fields";

type Props = {
  source: StockSource;
  fixedCatalog?: IntakeCatalogItem;
  initial?: Partial<FieldValues>;
  purchaseId?: string;
  revision?: number;
  resubmit?: boolean;
  rejectionReason?: string | null;
  onClose: () => void;
  onSuccess: (status: string) => void;
};

export function StockIntakeForm({ source, fixedCatalog, initial, purchaseId, revision, resubmit, rejectionReason, onClose, onSuccess }: Props) {
  const tabbed = source === "STOCK_INTAKE" && !purchaseId && !fixedCatalog;
  const [tab, setTab] = useState<"EXISTING" | "NEW">("EXISTING");
  const [catalog, setCatalog] = useState<IntakeCatalogItem[]>([]);
  const [catalogId, setCatalogId] = useState(fixedCatalog?.id ?? "");
  const [search, setSearch] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(!fixedCatalog);
  const [catalogError, setCatalogError] = useState(false);
  const [form, setForm] = useState<FieldValues>({
    itemName: fixedCatalog?.name ?? "", genericName: fixedCatalog?.genericName ?? "",
    category: fixedCatalog?.category ?? "", itemType: fixedCatalog?.itemType ?? "MEDICINE",
    formPotencySpec: fixedCatalog?.formPotencySpec ?? "", threshold: String(fixedCatalog?.threshold ?? 10),
    perOff: String(fixedCatalog?.perOff ?? 0), purchaseDate: pharmacyDate(), pkgPacks: "1", nosPerPack: "1",
    dosageForm: "", strength: "", specification: "", batchNo: "", mfgDate: "", expiryDate: "", perPackCost: "",
    perUnitSelling: "", supplierName: "", reason: "", isCredit: false, ...initial,
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const active = useRef(false);
  const key = useRef("");
  const creating = tabbed && tab === "NEW";
  const selected = creating ? undefined : fixedCatalog ?? catalog.find(medicine => medicine.id === catalogId);
  const visibleCatalog = catalog.filter(item => item.id === catalogId ||
    [item.name, item.genericName, item.formPotencySpec, item.category].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const showCatalog = !fixedCatalog && !creating;
  const cannotSubmit = showCatalog && (catalogLoading || catalogError || (tabbed && !selected));

  useEffect(() => {
    if (fixedCatalog) return;
    const controller = new AbortController();
    fetch("/api/pharmacist/medicines", { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Catalog unavailable");
        setCatalog((await response.json()).medicines);
      })
      .catch(() => { if (!controller.signal.aborted) setCatalogError(true); })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [fixedCatalog]);

  function selectMedicine(id: string) {
    setCatalogId(id);
    const medicine = catalog.find(item => item.id === id);
    setForm(current => ({ ...current, itemName: medicine?.name ?? "", genericName: medicine?.genericName ?? "",
      category: medicine?.category ?? "", itemType: medicine?.itemType ?? "MEDICINE",
      dosageForm: "", strength: "", specification: "",
      formPotencySpec: medicine?.formPotencySpec ?? "", threshold: String(medicine?.threshold ?? 10),
      perOff: String(medicine?.perOff ?? 0) }));
  }

  function changeTab(next: "EXISTING" | "NEW") {
    if (next === tab || saving) return;
    setTab(next);
    selectMedicine("");
    setSearch("");
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || cannotSubmit) return;
    active.current = true;
    setSaving(true);
    setError("");
    key.current ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    try {
      const endpoint = purchaseId ? `/api/inventory/medicines/${purchaseId}`
        : source === "PURCHASE_SHEET" ? "/api/inventory/medicines" : "/api/pharmacist/batches";
      const response = await fetch(endpoint, {
        method: purchaseId && !resubmit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key.current },
        body: JSON.stringify({ ...form, source, medicineId: selected?.id, revision, intent: tabbed ? tab : undefined }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status < 500) key.current = "";
        throw new Error(result.error || "Unable to submit the purchase.");
      }
      onSuccess(result.medicine.approvalStatus);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to submit the purchase.");
    } finally {
      active.current = false;
      setSaving(false);
    }
  }

  const title = resubmit ? "Edit rejected request" : purchaseId ? "Edit pending purchase"
    : source === "PURCHASE_SHEET" ? "Add Medicine" : source === "STOCK_INTAKE" ? "Pharmacy Stock Intake" : "Add Stock";
  const packages = Number(form.pkgPacks);
  const units = Number(form.nosPerPack);
  const cost = Number(form.perPackCost);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="stock-intake-title" className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <header className="sticky top-0 z-10 flex items-center justify-between bg-slate-900 px-5 py-4 text-white">
          <h2 id="stock-intake-title" className="flex items-center gap-2 text-sm font-bold"><Package className="size-4" />{title}</h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close"><X className="size-5" /></button>
        </header>
        <form onSubmit={submit} className="space-y-4 p-5 text-xs">
          {tabbed && <div role="tablist" aria-label="Stock intake type" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            {([["EXISTING", "Update Existing Stock"], ["NEW", "Add New Medicine"]] as const).map(([id, label]) => (
              <button type="button" key={id} id={`intake-tab-${id}`} role="tab" aria-selected={tab === id} aria-controls="intake-stock-panel"
                tabIndex={tab === id ? 0 : -1}
                onKeyDown={event => {
                  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                  event.preventDefault();
                  const next = event.key === "Home" ? "EXISTING" : event.key === "End" ? "NEW" : id === "NEW" ? "EXISTING" : "NEW";
                  changeTab(next);
                  document.getElementById(`intake-tab-${next}`)?.focus();
                }}
                onClick={() => changeTab(id)} disabled={saving}
                className={`min-h-10 rounded-lg p-2 font-bold ${tab === id ? "bg-white text-emerald-800 shadow-sm" : "text-slate-600"}`}>
                {label}
              </button>
            ))}
          </div>}
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 font-semibold text-rose-800">{error}</p>}
          {rejectionReason && <p className="rounded-lg bg-rose-50 p-3 text-rose-800"><strong>Rejection reason</strong><br />{rejectionReason}</p>}
          <div id="intake-stock-panel" role={tabbed ? "tabpanel" : undefined} aria-labelledby={tabbed ? `intake-tab-${tab}` : undefined} className="space-y-4">
            {showCatalog && <>
              {tabbed && <label className="block space-y-1 font-bold">Search medicines
                <input className={intakeInputClass} value={search} onChange={event => setSearch(event.target.value)}
                  disabled={catalogLoading || catalogError || saving} placeholder="Name, generic name or category" />
              </label>}
              <label className="block space-y-1 font-bold">Catalog medicine
                <select className={intakeInputClass} value={catalogId} onChange={event => selectMedicine(event.target.value)}
                  disabled={catalogLoading || catalogError || saving} required={tabbed}>
                  <option value="">{catalogLoading ? "Loading catalog…" : tabbed ? "Select medicine" : "Enter a new medicine"}</option>
                  {visibleCatalog.map(medicine => <option key={medicine.id} value={medicine.id}>
                    {medicine.name} · {medicine.genericName} · {medicine.formPotencySpec || medicine.category}
                  </option>)}
                </select>
              </label>
              {catalogError && <p role="alert" className="text-rose-700">Catalog unavailable. Reopen the form to try again.</p>}
              {tabbed && !catalogLoading && !catalogError && visibleCatalog.length === 0 && <p className="text-slate-600">No medicines match your search.</p>}
            </>}
            {selected && <div className="space-y-1 rounded-lg bg-slate-100 p-3">
              <strong>{selected.name}</strong>
              <p>{selected.genericName} · {selected.category} · {selected.itemType === "SURGICAL" ? "Surgical item" : "Medicine"}</p>
              {selected.totalStock !== undefined && <p><strong>{selected.totalStock}</strong> available</p>}
            </div>}
            {(!tabbed || creating || selected) && <IntakeFields values={form} onChange={setForm}
              catalogEditable={!selected} specification={creating ? "structured" : selected?.formPotencySpec ? "readonly" : "combined"} disabled={saving} />}
          </div>
          {(!tabbed || creating || selected) && <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900">
            {packages * units} units · PKR {(packages * cost).toFixed(2)} total · PKR {(units ? cost / units : 0).toFixed(2)} per unit
          </p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={saving} className="rounded-xl border px-4 py-2 font-bold">Close</button>
            <button type="submit" disabled={saving || cannotSubmit}
              className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white disabled:opacity-50">
              {saving ? "Submitting…" : resubmit ? "Resubmit for Approval" : purchaseId ? "Save pending changes" : "Submit for approval"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
