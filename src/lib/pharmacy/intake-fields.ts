export interface IntakeCatalogItem {
  id: string;
  name: string;
  genericName: string;
  category: string;
  itemType: string;
  formPotencySpec?: string | null;
  threshold: number;
  perOff: number;
  totalStock?: number;
}

export type IntakeFields = {
  itemName: string; genericName: string; category: string; itemType: string; formPotencySpec: string;
  dosageForm: string; strength: string; specification: string;
  batchNo: string; mfgDate: string; expiryDate: string; purchaseDate: string; pkgPacks: string;
  nosPerPack: string; perPackCost: string; perUnitSelling: string; perOff: string; threshold: string;
  supplierName: string; reason: string; isCredit: boolean;
};

export type IntakeSnapshot = Partial<{
  [K in keyof IntakeFields]: IntakeFields[K] | number | null;
}> & {
  medicineName?: string;
  medicineId?: string;
  source?: string;
  isNew?: boolean;
  batchNumber?: string;
  expiryDate?: string;
  qtyPurchased?: number;
  quantity?: number;
  totalCost?: number;
  purchasePrice?: number;
  sellingPrice?: number;
};

export function intakeSpecification(fields: { dosageForm?: string; strength?: string; specification?: string }) {
  return [fields.dosageForm, fields.strength, fields.specification].map(value => value?.trim()).filter(Boolean).join(" · ");
}

export function fieldsFromSnapshot(snapshot: IntakeSnapshot): IntakeFields {
  const str = (value: unknown) => value == null ? "" : String(value);
  const date = (value: unknown) => str(value).slice(0, 10);
  return {
    itemName: snapshot.medicineName ?? str(snapshot.itemName),
    genericName: str(snapshot.genericName), category: str(snapshot.category), itemType: str(snapshot.itemType) || "MEDICINE",
    formPotencySpec: str(snapshot.formPotencySpec), dosageForm: str(snapshot.dosageForm), strength: str(snapshot.strength),
    specification: str(snapshot.specification), batchNo: snapshot.batchNumber ?? str(snapshot.batchNo),
    mfgDate: date(snapshot.mfgDate), expiryDate: date(snapshot.expiryDate), purchaseDate: date(snapshot.purchaseDate),
    pkgPacks: str(snapshot.pkgPacks), nosPerPack: str(snapshot.nosPerPack), perPackCost: str(snapshot.perPackCost),
    perUnitSelling: str(snapshot.perUnitSelling ?? snapshot.sellingPrice), perOff: str(snapshot.perOff ?? 0),
    threshold: str(snapshot.threshold ?? 10), supplierName: str(snapshot.supplierName), reason: str(snapshot.reason),
    isCredit: snapshot.isCredit === true,
  };
}

export const intakeFieldLabels = {
  medicineName: "Medicine name", genericName: "Generic name", category: "Category",
  itemType: "Item type", formPotencySpec: "Form, potency or specification", dosageForm: "Form", strength: "Strength or potency",
  specification: "Specification", batchNumber: "Batch number", mfgDate: "Manufacturing date", expiryDate: "Expiry date",
  purchaseDate: "Purchase date", pkgPacks: "Packages", nosPerPack: "Units per package", quantity: "Quantity",
  perPackCost: "Cost per package", totalCost: "Total purchase cost", purchasePrice: "Unit purchase cost",
  sellingPrice: "Unit selling price", perOff: "Discount (%)", threshold: "Low stock threshold",
  supplierName: "Supplier", isCredit: "Purchase payment", reason: "Purchase note",
} as const;

export function displayIntakeValue(field: string, value: unknown) {
  if (field === "isCredit" && typeof value === "boolean") return value ? "Credit" : "Cash";
  if (value == null || value === "") return "—";
  return field.endsWith("Date") ? String(value).slice(0, 10) : String(value);
}
