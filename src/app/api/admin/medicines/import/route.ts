import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { submitStockIntakeCsv } from "@/lib/pharmacy/stock-intake";
import { stockError } from "@/lib/pharmacy/intake-response";
import { pharmacyDate } from "@/lib/pharmacy/availability";
import { parseCSV, detectHeaders } from "@/lib/csv-parser";
import { resolveMedicineCategory } from "@/lib/medicine-category";

interface RowValidationError {
  rowNumber: number;
  itemName: string;
  errors: string[];
}

/**
 * Scans text for unauthorized or forbidden special characters.
 * Allowed in medical inventory:
 * - Alphanumeric: a-z, A-Z, 0-9
 * - Spaces
 * - Standard pharmaceutical symbols: - . / % ( ) + & ' ,
 */
function getForbiddenSpecialChars(text: string): string[] {
  const forbidden = new Set<string>();
  for (const ch of text) {
    if (!/[a-zA-Z0-9\s\-./%()+&',]/.test(ch)) {
      forbidden.add(ch);
    }
  }
  return Array.from(forbidden);
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || (session.user.role !== "ADMIN" && session.user.role !== "PHARMACIST")) {
    return NextResponse.json({ error: "Unauthorized access" }, { status: 401 });
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json(
        { error: "No CSV file uploaded. Please select a valid .csv file." },
        { status: 400 }
      );
    }

    const fileName = file.name || "upload.csv";
    if (!fileName.toLowerCase().endsWith(".csv")) {
      return NextResponse.json(
        { error: "Invalid file type. Only CSV files (.csv) are accepted." },
        { status: 400 }
      );
    }

    // 1. NON-EMPTY CHECK
    const text = await file.text();
    if (!text || text.trim().length === 0) {
      return NextResponse.json(
        { error: "Non-Empty Check Failed: The uploaded CSV file is empty. Please upload a CSV file with valid data rows." },
        { status: 400 }
      );
    }

    const rows = parseCSV(text);
    if (rows.length < 2) {
      return NextResponse.json(
        {
          error:
            "Non-Empty Check Failed: The CSV file must contain a header row and at least one data row beneath the header.",
        },
        { status: 400 }
      );
    }

    // Ensure there are non-empty data rows beneath the header
    const dataRowsWithIndex = rows
      .slice(1)
      .map((row, idx) => ({ row, rowNumber: idx + 2 }))
      .filter(({ row }) => row.some((c) => c && c.trim().length > 0));

    if (dataRowsWithIndex.length === 0) {
      return NextResponse.json(
        {
          error:
            "Non-Empty Check Failed: The CSV file contains no valid data rows beneath the header.",
        },
        { status: 400 }
      );
    }

    // 2. COLUMN COMPLETENESS CHECK
    const rawHeaders = rows[0];
    const { mapping, missingRequired } = detectHeaders(rawHeaders);

    if (missingRequired.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Column Completeness Check Failed",
          missingHeaders: missingRequired,
          detectedHeaders: rawHeaders,
          message: `Column Completeness Check Failed: The uploaded CSV is missing mandatory column header(s): ${missingRequired.join(
            ", "
          )}. All mandatory columns must be strictly present.`,
        },
        { status: 400 }
      );
    }

    const validationErrors: RowValidationError[] = [];

    interface ValidatedRow {
      rowNumber: number;
      name: string;
      specification: string;
      category: string;
      sellingPrice: number;
      quantity: number;
      purchasePrice: number;
      threshold: number;
      perOff: number;
      batchNo: string;
      expiryDate: Date;
      isCredit: boolean;
    }

    const validatedItems: ValidatedRow[] = [];

    // 3, 4, 5. ROW-BY-ROW VALIDATION (Data Type, Special Character, No Duplicate Restrictions)
    dataRowsWithIndex.forEach(({ row, rowNumber }) => {
      const rowErrors: string[] = [];

      const rawName = (row[mapping.nameIdx] ?? "").trim();
      const rawCategory = (row[mapping.categoryIdx] ?? "").trim();
      const rawSelling = (row[mapping.sellingPriceIdx] ?? "").trim();
      const rawQty = (row[mapping.quantityIdx] ?? "").trim();
      const rawPurchase =
        mapping.purchasePriceIdx !== -1
          ? (row[mapping.purchasePriceIdx] ?? "").trim()
          : "";
      const rawThreshold =
        mapping.thresholdIdx !== -1
          ? (row[mapping.thresholdIdx] ?? "").trim()
          : "";
      const rawPerOff =
        mapping.perOffIdx !== -1
          ? (row[mapping.perOffIdx] ?? "").trim()
          : "";
      const rawBatchNo =
        mapping.batchNoIdx !== -1
          ? (row[mapping.batchNoIdx] ?? "").trim()
          : "";
      const rawExpiry =
        mapping.expiryDateIdx !== -1
          ? (row[mapping.expiryDateIdx] ?? "").trim()
          : "";
      const rawCredit =
        mapping.creditStatusIdx !== -1
          ? (row[mapping.creditStatusIdx] ?? "").trim()
          : "";

      // 4. SPECIAL CHARACTER RESTRICTIONS (Name & Category)
      if (!rawName) {
        rowErrors.push("Medicine Name cannot be empty.");
      } else {
        const forbiddenInName = getForbiddenSpecialChars(rawName);
        if (forbiddenInName.length > 0) {
          rowErrors.push(
            `Medicine Name contains unauthorized or forbidden special character(s): ${forbiddenInName
              .map((c) => `'${c}'`)
              .join(", ")}. Allowed characters: letters, numbers, spaces, and: - . / % ( ) + & ' ,`
          );
        }
      }

      if (rawCategory) {
        const forbiddenInCat = getForbiddenSpecialChars(rawCategory);
        if (forbiddenInCat.length > 0) {
          rowErrors.push(
            `Category / Specification contains unauthorized or forbidden special character(s): ${forbiddenInCat
              .map((c) => `'${c}'`)
              .join(", ")}. Allowed characters: letters, numbers, spaces, and: - . / % ( ) + & ' ,`
          );
        }
      }

      if (rawBatchNo) {
        const forbiddenInBatch = getForbiddenSpecialChars(rawBatchNo);
        if (forbiddenInBatch.length > 0) {
          rowErrors.push(
            `Batch Number contains unauthorized or forbidden special character(s): ${forbiddenInBatch
              .map((c) => `'${c}'`)
              .join(", ")}.`
          );
        }
      }

      // 3. DATA TYPE VALIDATION: Numerical Fields
      // Validate Selling Price
      const cleanSelling = rawSelling.replace(/^(rs\.?|\$)\s*/i, "").replace(/,/g, "").trim();
      const parsedSelling = cleanSelling !== "" ? Number(cleanSelling) : NaN;
      if (cleanSelling === "" || isNaN(parsedSelling)) {
        rowErrors.push(
          `Selling Price must be a valid numeric data type (e.g. 25.00), received '${rawSelling}'.`
        );
      } else if (parsedSelling < 0) {
        rowErrors.push(
          `Selling Price cannot be negative, received '${rawSelling}'.`
        );
      }

      // Validate Quantity (QTY)
      const cleanQty = rawQty.replace(/,/g, "").trim();
      const parsedQty = cleanQty !== "" ? Number(cleanQty) : NaN;
      if (cleanQty === "" || isNaN(parsedQty) || !Number.isInteger(parsedQty)) {
        rowErrors.push(
          `Quantity (QTY) must be a valid whole integer numeric data type (e.g. 100), received '${rawQty}'.`
        );
      } else if (parsedQty < 0) {
        rowErrors.push(
          `Quantity (QTY) cannot be negative, received '${rawQty}'.`
        );
      }

      // Validate Purchase Price (optional numeric)
      let parsedPurchase = 0;
      if (rawPurchase) {
        const cleanPurchase = rawPurchase.replace(/^(rs\.?|\$)\s*/i, "").replace(/,/g, "").trim();
        parsedPurchase = cleanPurchase !== "" ? Number(cleanPurchase) : NaN;
        if (isNaN(parsedPurchase)) {
          rowErrors.push(
            `Purchase Price must be a valid numeric data type, received '${rawPurchase}'.`
          );
        } else if (parsedPurchase < 0) {
          rowErrors.push(
            `Purchase Price cannot be negative, received '${rawPurchase}'.`
          );
        }
      } else {
        rowErrors.push("Purchase price is required.");
      }

      // Validate Alert Threshold (optional integer)
      let parsedThreshold = 10;
      if (rawThreshold) {
        const cleanThresh = rawThreshold.replace(/,/g, "").trim();
        const numThresh = cleanThresh !== "" ? Number(cleanThresh) : NaN;
        if (isNaN(numThresh) || !Number.isInteger(numThresh) || numThresh < 0) {
          rowErrors.push(
            `Alert Threshold must be a valid non-negative whole integer numeric data type, received '${rawThreshold}'.`
          );
        } else {
          parsedThreshold = numThresh;
        }
      }

      // Validate Per-Off discount rate (optional numeric 0-100)
      let parsedPerOff = 0;
      if (rawPerOff) {
        const cleanPerOff = rawPerOff.replace(/%/g, "").trim();
        const numPerOff = cleanPerOff !== "" ? Number(cleanPerOff) : NaN;
        if (isNaN(numPerOff) || numPerOff < 0 || numPerOff > 100) {
          rowErrors.push(
            `Per-Off discount must be a valid numeric percentage between 0 and 100, received '${rawPerOff}'.`
          );
        } else {
          parsedPerOff = numPerOff;
        }
      }

      // Physical receiving requires the actual batch and expiry date.
      let parsedExpiry = new Date(NaN);
      if (!rawExpiry) rowErrors.push("Expiry date is required.");
      if (rawExpiry) {
        const expDate = new Date(rawExpiry);
        if (isNaN(expDate.getTime()) || (/^\d{4}-\d{2}-\d{2}$/.test(rawExpiry) && expDate.toISOString().slice(0, 10) !== rawExpiry)) {
          rowErrors.push(
            `Expiry Date must be a valid date format (e.g. YYYY-MM-DD or DD-Mon-YYYY), received '${rawExpiry}'.`
          );
        } else {
          parsedExpiry = expDate;
        }
      }

      // Credit Status
      const isCredit =
        rawCredit.toLowerCase() === "credit" ||
        rawCredit.toLowerCase() === "true" ||
        rawCredit.toLowerCase() === "yes";

      if (!rawBatchNo) rowErrors.push("Batch number is required.");

      if (rowErrors.length > 0) {
        validationErrors.push({
          rowNumber,
          itemName: rawName || `Row #${rowNumber}`,
          errors: rowErrors,
        });
      } else {
        const category = resolveMedicineCategory(
          rawName,
          rawCategory,
          rawCategory
        );

        validatedItems.push({
          rowNumber,
          name: rawName,
          specification: rawCategory || "Standard",
          category,
          sellingPrice: parsedSelling,
          quantity: parsedQty,
          purchasePrice: parsedPurchase,
          threshold: parsedThreshold,
          perOff: parsedPerOff,
          batchNo: rawBatchNo.toUpperCase(),
          expiryDate: parsedExpiry,
          isCredit,
        });
      }
    });

    // If validation fails, halt import and return detailed row-by-row error report
    if (validationErrors.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: "CSV Validation Failed",
          totalRows: dataRowsWithIndex.length,
          invalidRowsCount: validationErrors.length,
          validRowsCount: validatedItems.length,
          errors: validationErrors,
          message: `Validation failed: Found ${validationErrors.length} invalid row(s) out of ${dataRowsWithIndex.length}. No records have been imported. Please correct the reported issues and re-upload.`,
        },
        { status: 422 }
      );
    }

    // 5. Submit every validated row as an intake request in one transaction.
    const purchaseDate = pharmacyDate();
    const count = await submitStockIntakeCsv(session.user, validatedItems.map(item => ({
      rowNumber: item.rowNumber,
      body: {
        itemName: item.name, genericName: item.specification, category: item.category, itemType: "MEDICINE",
        formPotencySpec: item.specification, batchNo: item.batchNo, expiryDate: item.expiryDate.toISOString().slice(0, 10),
        purchaseDate, pkgPacks: item.quantity, nosPerPack: 1, perPackCost: item.purchasePrice,
        perUnitSelling: item.sellingPrice, threshold: item.threshold, perOff: item.perOff, isCredit: item.isCredit,
      },
    })));
    return NextResponse.json({ success: true, count, message: `${count} medicine purchase row(s) are in the intake workflow.` });
  } catch (error) {
    return stockError(error);
  }
}
