"use client";

import type { IntakeFields as FieldValues } from "@/lib/pharmacy/intake-fields";

type FieldName = Exclude<keyof FieldValues, "isCredit">;
const fields: [FieldName, string, "text" | "date" | "number" | "money", boolean][] = [
  ["itemName", "Medicine name", "text", true],
  ["genericName", "Generic name", "text", true],
  ["category", "Category", "text", true],
  ["formPotencySpec", "Form, potency or specification", "text", true],
  ["dosageForm", "Form", "text", true],
  ["strength", "Strength or potency", "text", false],
  ["specification", "Specification", "text", false],
  ["batchNo", "Batch number", "text", true],
  ["mfgDate", "Manufacturing date", "date", false],
  ["expiryDate", "Expiry date", "date", true],
  ["purchaseDate", "Purchase date", "date", true],
  ["pkgPacks", "Number of packages", "number", true],
  ["nosPerPack", "Units per package", "number", true],
  ["perPackCost", "Cost per package (PKR)", "money", true],
  ["perUnitSelling", "Selling price per unit (PKR)", "money", true],
  ["perOff", "Discount (%)", "money", true],
  ["threshold", "Low stock threshold", "number", true],
  ["supplierName", "Supplier", "text", false],
  ["reason", "Purchase note", "text", false],
];
const catalogFields: FieldName[] = ["itemName", "genericName", "category"];
const specificationFields: FieldName[] = ["formPotencySpec", "dosageForm", "strength", "specification"];

export const intakeInputClass = "w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:outline-emerald-600";

export function IntakeFields({ values, onChange, catalogEditable, specification, showThreshold = true, disabled }: {
  values: FieldValues;
  onChange: (values: FieldValues) => void;
  catalogEditable: boolean;
  specification: "structured" | "combined" | "readonly" | "hidden";
  showThreshold?: boolean;
  disabled?: boolean;
}) {
  const visible = fields.filter(([name]) => {
    if (name === "threshold") return showThreshold;
    if (catalogFields.includes(name)) return catalogEditable;
    if (!specificationFields.includes(name)) return true;
    if (specification === "hidden") return false;
    return specification === "structured" ? name !== "formPotencySpec" : name === "formPotencySpec";
  });

  return <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3" disabled={disabled}>
    {catalogEditable && <label className="space-y-1 font-bold">
      Item type
      <select className={intakeInputClass} value={values.itemType} onChange={event => onChange({ ...values, itemType: event.target.value })}>
        <option value="MEDICINE">Medicine</option><option value="SURGICAL">Surgical item</option>
      </select>
    </label>}
    {visible.map(([name, label, type, required]) => (
      <label className="space-y-1 font-bold" key={name}>
        {label}
        <input className={intakeInputClass} type={type === "money" ? "number" : type} required={required}
          readOnly={name === "formPotencySpec" && specification === "readonly"}
          min={type === "number" || type === "money" ? (name === "pkgPacks" || name === "nosPerPack" ? 1 : 0) : undefined}
          max={name === "perOff" ? 100 : undefined} maxLength={type === "text" ? (name === "reason" ? 500 : 160) : undefined}
          step={type === "money" ? "0.01" : undefined} value={values[name]} onChange={event => onChange({ ...values, [name]: event.target.value })} />
      </label>
    ))}
    <label className="space-y-1 font-bold">
      Purchase payment
      <select className={intakeInputClass} value={values.isCredit ? "credit" : "cash"}
        onChange={event => onChange({ ...values, isCredit: event.target.value === "credit" })}>
        <option value="cash">Cash</option><option value="credit">Credit</option>
      </select>
    </label>
  </fieldset>;
}
