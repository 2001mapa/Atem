import { createHash } from "node:crypto";
import type { XlsxCellValue, XlsxSheetRows, XlsxWorkbookData } from "../inventory/xlsx.ts";

const MAX_DESCRIPTION_LENGTH = 800;

export const INVOICE_PRODUCT_HEADERS = [
  "referencia",
  "cantidad",
  "costo_unitario",
  "nombre",
  "categoria",
  "descripcion",
  "precio_detal",
  "precio_mayorista",
  "minimo_mayorista",
  "activo",
] as const;

export const MAX_INVOICE_ROWS = 2000;

export interface ExistingProductSnapshot {
  id: string;
  sku: string;
  name: string;
  category: string;
  description: string;
  cost: number;
  averageCost: number;
  retailPrice: number;
  wholesalePrice: number;
  wholesaleMinimum: number;
  onHand: number;
  reserved: number;
  active: boolean;
  hasLots: boolean;
}

export interface InvoicePreviewIssue {
  sheet: "Archivo" | "Productos";
  row: number;
  sku: string | null;
  message: string;
}

export interface ValidatedInvoiceLine {
  row: number;
  sku: string;
  kind: "restock" | "new";
  productId: string | null;
  name: string;
  category: string;
  description: string;
  quantity: number;
  unitCost: number;
  lineTotal: number;
  previousOnHand: number;
  previousCost: number;
  estimatedAverageCost: number;
  currentRetailPrice: number | null;
  currentWholesalePrice: number | null;
  retailPrice: number;
  wholesalePrice: number;
  wholesaleMinimum: number;
  active: boolean;
  priceChangeIgnored: boolean;
}

export interface InvoiceReceptionPreview {
  headerValid: boolean;
  totalRows: number;
  validLinesCount: number;
  restockCount: number;
  newProductsCount: number;
  totalUnits: number;
  totalAmount: number;
  lines: ValidatedInvoiceLine[];
  errors: InvoicePreviewIssue[];
  warnings: InvoicePreviewIssue[];
  canConfirm: boolean;
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizeHeader(value: XlsxCellValue | undefined): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "_");
}

function cellText(value: XlsxCellValue | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function parsePositiveInt(value: XlsxCellValue | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = typeof value === "number" ? value : Number(String(value).replace(/,/g, ".").trim());
  if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw <= 0) return null;
  return raw;
}

function parseMoneyValue(value: XlsxCellValue | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? roundMoney(value) : null;
  }
  const text = String(value).replace(/\s/g, "").replace(/\$/g, "").replace(/,/g, "");
  if (!text) return null;
  const num = Number(text);
  return Number.isFinite(num) && num >= 0 ? roundMoney(num) : null;
}

function parseActiveValue(value: XlsxCellValue | undefined): { valid: boolean; value: boolean } {
  const text = cellText(value).toLowerCase();
  if (!text) return { valid: true, value: true };
  if (["si", "sí", "true", "1", "activo", "activa", "yes"].includes(text)) {
    return { valid: true, value: true };
  }
  if (["no", "false", "0", "inactivo", "inactiva"].includes(text)) {
    return { valid: true, value: false };
  }
  return { valid: false, value: true };
}

function isRowEmpty(row: XlsxCellValue[]): boolean {
  return row.every((cell) => cellText(cell) === "");
}

/**
 * Calcula el costo promedio ponderado al recibir mercancía:
 * (onHandPrev * averageCostPrev + incomingQty * incomingUnitCost) / (onHandPrev + incomingQty)
 * Si onHandPrev <= 0, adopta directamente el costo del nuevo lote.
 */
export function computeWeightedAverageCost(
  previousOnHand: number,
  previousAverageCost: number,
  incomingQuantity: number,
  incomingUnitCost: number
): number {
  const qty = Math.max(0, Math.floor(incomingQuantity));
  const unitCost = Number.isFinite(incomingUnitCost) && incomingUnitCost >= 0 ? incomingUnitCost : 0;
  if (qty <= 0) return roundMoney(previousAverageCost);
  const prevQty = Number.isFinite(previousOnHand) && previousOnHand > 0 ? Math.floor(previousOnHand) : 0;
  const prevCost =
    Number.isFinite(previousAverageCost) && previousAverageCost >= 0 ? previousAverageCost : 0;

  if (prevQty <= 0) {
    return roundMoney(unitCost);
  }
  return roundMoney(((prevQty * prevCost) + (qty * unitCost)) / (prevQty + qty));
}

export function buildInvoiceReceptionTemplateSheets(): { name: string; rows: XlsxSheetRows }[] {
  return [
    {
      name: "Instrucciones",
      rows: [
        ["ATEM Oro Laminado 18K — Plantilla Oficial de Recepción de Factura de Proveedor"],
        [""],
        ["REGLAS IMPORTANTES"],
        ["1. Un archivo corresponde exactamente a UNA factura y UN proveedor."],
        ["2. El proveedor, número de factura, fecha y vencimiento se seleccionan en la interfaz antes de subir este archivo."],
        ["3. No incluyas columnas de proveedor ni número de factura por fila."],
        ["4. No repitas la misma referencia (SKU) dentro de la misma factura."],
        ["5. Para referencias EXISTENTES: solo son obligatorias las columnas referencia, cantidad y costo_unitario."],
        ["6. Para referencias NUEVAS: debes diligenciar también nombre, categoria, descripcion, precio_detal y precio_mayorista."],
        ["7. Los precios de venta Detal y Mayorista de productos existentes NO cambian automáticamente al recibir mercancía."],
        ["8. El costo promedio ponderado sí se recalcula automáticamente con el nuevo lote recibido."],
        ["9. No vuelvas a cargar la misma factura del mismo proveedor: el sistema bloqueará duplicados."],
        [""],
        ["DESCRIPCIÓN DE COLUMNAS (HOJA Productos)"],
        ["Columna", "Obligatorio en SKU existente", "Obligatorio en SKU nuevo", "Descripción"],
        ["referencia", "Sí", "Sí", "SKU único del producto (sin repetir en la factura)."],
        ["cantidad", "Sí", "Sí", "Unidades enteras recibidas (> 0)."],
        ["costo_unitario", "Sí", "Sí", "Costo unitario real de compra en esta factura (>= 0)."],
        ["nombre", "No", "Sí", "Nombre comercial del producto nuevo (2 a 160 caracteres)."],
        ["categoria", "No", "Sí", "Categoría del producto nuevo (ej. Anillos, Cadenas, Balines)."],
        ["descripcion", "No", "Sí", "Descripción breve del producto nuevo (hasta 800 caracteres)."],
        ["precio_detal", "No (se conserva el actual)", "Sí", "Precio de venta Detal (> 0)."],
        ["precio_mayorista", "No (se conserva el actual)", "Sí", "Precio de venta Mayorista base (> 0)."],
        ["minimo_mayorista", "No", "Opcional (por defecto 1)", "Cantidad mínima para aplicar precio mayorista (>= 1)."],
        ["activo", "No", "Opcional (por defecto SI)", "SI o NO para publicar en catálogo."],
      ],
    },
    {
      name: "Productos",
      rows: [[...INVOICE_PRODUCT_HEADERS]],
    },
  ];
}

export function validateInvoiceReceptionWorkbook(
  workbook: XlsxWorkbookData,
  existingProductsBySku: ReadonlyMap<string, ExistingProductSnapshot>
): InvoiceReceptionPreview {
  const errors: InvoicePreviewIssue[] = [];
  const warnings: InvoicePreviewIssue[] = [];

  const sheetEntry = Object.entries(workbook).find(
    ([name]) => normalizeHeader(name) === "productos"
  );

  if (!sheetEntry) {
    errors.push({
      sheet: "Archivo",
      row: 1,
      sku: null,
      message: "El archivo no contiene la hoja obligatoria 'Productos'.",
    });
    return {
      headerValid: false,
      totalRows: 0,
      validLinesCount: 0,
      restockCount: 0,
      newProductsCount: 0,
      totalUnits: 0,
      totalAmount: 0,
      lines: [],
      errors,
      warnings,
      canConfirm: false,
    };
  }

  const rows = sheetEntry[1] ?? [];
  const headerRow = rows[0] ?? [];
  const colIndex = new Map<string, number>();
  headerRow.forEach((cell, idx) => {
    const norm = normalizeHeader(cell);
    if (norm && !colIndex.has(norm)) colIndex.set(norm, idx);
  });

  let headerValid = true;
  for (const requiredCol of INVOICE_PRODUCT_HEADERS) {
    if (!colIndex.has(requiredCol)) {
      headerValid = false;
      errors.push({
        sheet: "Productos",
        row: 1,
        sku: null,
        message: `Falta la columna obligatoria '${requiredCol}' en la hoja Productos.`,
      });
    }
  }

  if (colIndex.has("proveedor") || colIndex.has("numero_factura") || colIndex.has("factura")) {
    warnings.push({
      sheet: "Productos",
      row: 1,
      sku: null,
      message:
        "El proveedor y número de factura se seleccionan en la interfaz; cualquier columna de proveedor o factura en el Excel será ignorada.",
    });
  }

  if (!headerValid) {
    return {
      headerValid: false,
      totalRows: 0,
      validLinesCount: 0,
      restockCount: 0,
      newProductsCount: 0,
      totalUnits: 0,
      totalAmount: 0,
      lines: [],
      errors,
      warnings,
      canConfirm: false,
    };
  }

  const dataRows = rows.slice(1);
  if (dataRows.length > MAX_INVOICE_ROWS) {
    errors.push({
      sheet: "Productos",
      row: 1,
      sku: null,
      message: `La factura supera el máximo permitido de ${MAX_INVOICE_ROWS} líneas.`,
    });
  }

  const seenSkus = new Set<string>();
  const lines: ValidatedInvoiceLine[] = [];
  let nonEmptyRows = 0;
  let restockCount = 0;
  let newProductsCount = 0;
  let totalUnits = 0;
  let totalAmountRaw = 0;

  const getCell = (row: XlsxCellValue[], col: string): XlsxCellValue | undefined => {
    const idx = colIndex.get(col);
    return idx === undefined ? undefined : row[idx];
  };

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i] ?? [];
    if (isRowEmpty(row)) continue;
    nonEmptyRows += 1;
    const excelRow = i + 2;

    const sku = cellText(getCell(row, "referencia")).toUpperCase();
    if (!sku || sku.length > 64) {
      errors.push({
        sheet: "Productos",
        row: excelRow,
        sku: sku || null,
        message: "La referencia (SKU) es obligatoria y debe tener entre 1 y 64 caracteres.",
      });
      continue;
    }

    if (seenSkus.has(sku)) {
      errors.push({
        sheet: "Productos",
        row: excelRow,
        sku,
        message: `La referencia ${sku} está repetida en la factura. Cada SKU debe aparecer una sola vez.`,
      });
      continue;
    }
    seenSkus.add(sku);

    const quantity = parsePositiveInt(getCell(row, "cantidad"));
    if (quantity === null) {
      errors.push({
        sheet: "Productos",
        row: excelRow,
        sku,
        message: "La cantidad debe ser un número entero mayor a 0.",
      });
      continue;
    }

    const unitCost = parseMoneyValue(getCell(row, "costo_unitario"));
    if (unitCost === null) {
      errors.push({
        sheet: "Productos",
        row: excelRow,
        sku,
        message: "El costo unitario es obligatorio y debe ser mayor o igual a 0.",
      });
      continue;
    }

    const existing = existingProductsBySku.get(sku);
    const lineTotal = roundMoney(quantity * unitCost);

    if (existing) {
      const excelRetail = parseMoneyValue(getCell(row, "precio_detal"));
      const excelWholesale = parseMoneyValue(getCell(row, "precio_mayorista"));
      const retailDiff = excelRetail !== null && Math.abs(excelRetail - existing.retailPrice) > 0.009;
      const wholesaleDiff =
        excelWholesale !== null && Math.abs(excelWholesale - existing.wholesalePrice) > 0.009;
      const priceChangeIgnored = retailDiff || wholesaleDiff;

      if (priceChangeIgnored) {
        warnings.push({
          sheet: "Productos",
          row: excelRow,
          sku,
          message: `El Excel incluye precios diferentes para ${sku}; se conservarán los precios Detal/Mayorista actuales del catálogo.`,
        });
      }

      // Si ya existen lotes reales, usa average_cost; si aún no hay lotes, usa products.cost.
      const prevCostBase = existing.hasLots ? existing.averageCost : existing.cost;
      const estimatedAverageCost = computeWeightedAverageCost(
        existing.onHand,
        prevCostBase,
        quantity,
        unitCost
      );

      lines.push({
        row: excelRow,
        sku,
        kind: "restock",
        productId: existing.id,
        name: existing.name,
        category: existing.category,
        description: existing.description,
        quantity,
        unitCost,
        lineTotal,
        previousOnHand: existing.onHand,
        previousCost: prevCostBase,
        estimatedAverageCost,
        currentRetailPrice: existing.retailPrice,
        currentWholesalePrice: existing.wholesalePrice,
        retailPrice: existing.retailPrice,
        wholesalePrice: existing.wholesalePrice,
        wholesaleMinimum: existing.wholesaleMinimum,
        active: existing.active,
        priceChangeIgnored,
      });

      restockCount += 1;
      totalUnits += quantity;
      totalAmountRaw += lineTotal;
    } else {
      const name = cellText(getCell(row, "nombre"));
      const category = cellText(getCell(row, "categoria"));
      const description = cellText(getCell(row, "descripcion"));
      const retailPrice = parseMoneyValue(getCell(row, "precio_detal"));
      const wholesalePrice = parseMoneyValue(getCell(row, "precio_mayorista"));
      const minCell = getCell(row, "minimo_mayorista");
      const wholesaleMinimum = cellText(minCell) === "" ? 1 : parsePositiveInt(minCell);
      const activeParsed = parseActiveValue(getCell(row, "activo"));

      const rowErrors: string[] = [];
      if (name.length < 2 || name.length > 160) {
        rowErrors.push("nombre (2 a 160 caracteres)");
      }
      if (category.length < 1 || category.length > 80) {
        rowErrors.push("categoría");
      }
      if (description.length < 1 || description.length > MAX_DESCRIPTION_LENGTH) {
        rowErrors.push(`descripción (1 a ${MAX_DESCRIPTION_LENGTH} caracteres)`);
      }
      if (retailPrice === null || retailPrice <= 0) {
        rowErrors.push("precio_detal (> 0)");
      }
      if (wholesalePrice === null || wholesalePrice <= 0) {
        rowErrors.push("precio_mayorista (> 0)");
      }
      if (wholesaleMinimum === null || wholesaleMinimum < 1) {
        rowErrors.push("minimo_mayorista entero >= 1");
      }
      if (!activeParsed.valid) {
        rowErrors.push("activo válido (SI/NO)");
      }

      if (rowErrors.length > 0) {
        errors.push({
          sheet: "Productos",
          row: excelRow,
          sku,
          message: `Producto nuevo ${sku} con datos incompletos o inválidos: falta ${rowErrors.join(", ")}.`,
        });
        continue;
      }

      lines.push({
        row: excelRow,
        sku,
        kind: "new",
        productId: null,
        name,
        category,
        description,
        quantity,
        unitCost,
        lineTotal,
        previousOnHand: 0,
        previousCost: 0,
        estimatedAverageCost: unitCost,
        currentRetailPrice: null,
        currentWholesalePrice: null,
        retailPrice: retailPrice!,
        wholesalePrice: wholesalePrice!,
        wholesaleMinimum: wholesaleMinimum!,
        active: activeParsed.value,
        priceChangeIgnored: false,
      });

      newProductsCount += 1;
      totalUnits += quantity;
      totalAmountRaw += lineTotal;
    }
  }

  return {
    headerValid,
    totalRows: nonEmptyRows,
    validLinesCount: lines.length,
    restockCount,
    newProductsCount,
    totalUnits,
    totalAmount: roundMoney(totalAmountRaw),
    lines,
    errors,
    warnings,
    canConfirm: headerValid && errors.length === 0 && lines.length > 0,
  };
}


export interface CanonicalInvoiceLineInput {
  sku: string;
  quantity: number;
  unitCost: number;
  name?: string;
  category?: string;
  description?: string;
  retailPrice?: number;
  wholesalePrice?: number;
  wholesaleMinimum?: number;
  active?: boolean;
}

export function computeInvoiceReceptionFingerprint(input: {
  organizationId: string;
  supplierId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueAt?: string | null;
  note?: string | null;
  items: readonly CanonicalInvoiceLineInput[];
}): string {
  const normalizedItems = [...input.items]
    .map((item) => ({
      sku: item.sku.trim().toUpperCase(),
      quantity: Math.floor(item.quantity),
      unitCost: roundMoney(item.unitCost).toFixed(2),
      name: (item.name ?? "").trim(),
      category: (item.category ?? "").trim(),
      description: (item.description ?? "").trim(),
      retailPrice: roundMoney(item.retailPrice ?? 0).toFixed(2),
      wholesalePrice: roundMoney(item.wholesalePrice ?? 0).toFixed(2),
      wholesaleMinimum: Math.max(1, Math.floor(item.wholesaleMinimum ?? 1)),
      active: item.active ?? true,
    }))
    .sort((a, b) => a.sku.localeCompare(b.sku));

  const payload = JSON.stringify({
    organizationId: input.organizationId.trim().toLowerCase(),
    supplierId: input.supplierId.trim().toLowerCase(),
    invoiceNumber: input.invoiceNumber.trim().toLowerCase(),
    invoiceDate: input.invoiceDate.trim(),
    dueAt: input.dueAt ? new Date(input.dueAt).toISOString() : "auto",
    note: (input.note ?? "").trim(),
    items: normalizedItems,
  });

  return createHash("sha256").update(payload, "utf8").digest("hex");
}

export interface RawLotOriginEntry {
  id: string;
  lotCode: string;
  supplierName: string | null;
  invoiceNumber: string | null;
  receivedAt: string;
  initialQuantity: number;
  remainingQuantity: number;
  unitCost: number;
}

export interface LotOriginEntry extends RawLotOriginEntry {
  consumedQuantity: number;
}

export function computeProductLotOriginSummary(
  onHand: number,
  lots: readonly RawLotOriginEntry[]
): {
  lots: LotOriginEntry[];
  lotsRemainingTotal: number;
  untrackedLegacyUnits: number;
  hasLotOverflowAnomaly: boolean;
} {
  const safeOnHand = Math.max(0, Math.floor(onHand));
  let lotsRemainingTotal = 0;
  const normalizedLots: LotOriginEntry[] = lots.map((lot) => {
    const initial = Math.max(0, Math.floor(lot.initialQuantity));
    const remaining = Math.max(0, Math.min(initial, Math.floor(lot.remainingQuantity)));
    lotsRemainingTotal += remaining;
    return {
      ...lot,
      initialQuantity: initial,
      remainingQuantity: remaining,
      consumedQuantity: Math.max(0, initial - remaining),
    };
  });

  const hasLotOverflowAnomaly = lotsRemainingTotal > safeOnHand;
  const untrackedLegacyUnits = Math.max(0, safeOnHand - lotsRemainingTotal);

  return {
    lots: normalizedLots,
    lotsRemainingTotal,
    untrackedLegacyUnits,
    hasLotOverflowAnomaly,
  };
}
