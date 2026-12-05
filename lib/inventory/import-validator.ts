import type { XlsxCellValue, XlsxWorkbookData } from "./xlsx.ts";

export const PRODUCT_HEADERS = [
  "referencia",
  "nombre",
  "descripcion",
  "categoria",
  "costo_unitario",
  "precio_detal",
  "precio_mayorista",
  "minimo_mayorista",
  "stock_inicial",
  "imagen_url",
  "activo",
] as const;

export const TIER_HEADERS = [
  "referencia",
  "cantidad_minima",
  "precio_unitario",
] as const;

export const MAX_IMPORT_ROWS = 5000;
export const MAX_DESCRIPTION_LENGTH = 800;

export type InventoryRole = "owner" | "admin" | "operator" | "viewer";

export type WholesaleTierInput = {
  minimumQuantity: number;
  unitPrice: number;
};

export type NormalizedProductItem = {
  sku: string;
  name: string;
  description: string;
  category: string;
  cost: number;
  retailPrice: number;
  wholesalePrice: number;
  wholesaleMinimum: number;
  initialStock: number;
  imageUrl: string | null;
  active: boolean;
  tiers: WholesaleTierInput[];
};

export type ImportIssue = {
  sheet: "Archivo" | "Productos" | "Escalas";
  row: number;
  sku: string | null;
  message: string;
};

export type ImportPreviewResult = {
  totalRows: number;
  validProducts: number;
  newCount: number;
  updateCount: number;
  errorRowsCount: number;
  validTiersCount: number;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  items: NormalizedProductItem[];
};

export type SingleProductValidationResult =
  | { ok: true; item: NormalizedProductItem }
  | { ok: false; fieldErrors: Record<string, string>; error: string };

export function canManageInventory(role: InventoryRole): boolean {
  return role === "owner" || role === "admin" || role === "operator";
}

export function canAccessOrganizationProduct(
  actorOrganizationId: string,
  productOrganizationId: string
): boolean {
  return Boolean(actorOrganizationId) && actorOrganizationId === productOrganizationId;
}

export function sanitizeText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
}

export function isValidProductImageUrl(raw: string | null): boolean {
  if (!raw) return true;
  if (raw.startsWith("/")) {
    return !raw.startsWith("//") && !raw.includes("\\") && raw.length <= 500;
  }
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && raw.length <= 500;
  } catch {
    return false;
  }
}

function parseStrictNumber(raw: XlsxCellValue | unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/\$/g, "").replace(/\s+/g, "");
  if (!cleaned) return null;
  // Acepta números simples o con separadores de miles estilo 68.000 si no es decimal ambiguo.
  const normalized = /^\d{1,3}(\.\d{3})+$/.test(cleaned)
    ? cleaned.replace(/\./g, "")
    : cleaned.replace(/,/g, ".");
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

export function validateSingleProductInput(input: {
  sku?: unknown;
  name?: unknown;
  description?: unknown;
  category?: unknown;
  cost?: unknown;
  retailPrice?: unknown;
  wholesalePrice?: unknown;
  wholesaleMinimum?: unknown;
  initialStock?: unknown;
  imageUrl?: unknown;
  active?: unknown;
  tiers?: unknown;
  isEdit?: boolean;
}): SingleProductValidationResult {
  const fieldErrors: Record<string, string> = {};

  const sku = typeof input.sku === "string" ? sanitizeText(input.sku).toUpperCase() : "";
  const name = typeof input.name === "string" ? sanitizeText(input.name) : "";
  const description = typeof input.description === "string" ? sanitizeText(input.description) : "";
  const category = typeof input.category === "string" ? sanitizeText(input.category) : "";
  const imageUrlRaw =
    input.imageUrl === null || input.imageUrl === undefined
      ? ""
      : typeof input.imageUrl === "string"
        ? sanitizeText(input.imageUrl)
        : "__INVALID__";

  if (!sku || sku.length > 64) {
    fieldErrors.sku = "Ingresa una referencia válida (1 a 64 caracteres).";
  }
  if (name.length < 2 || name.length > 160) {
    fieldErrors.name = "Ingresa un nombre válido (2 a 160 caracteres).";
  }
  if (description.length < 1 || description.length > MAX_DESCRIPTION_LENGTH) {
    fieldErrors.description = `La descripción es obligatoria (máximo ${MAX_DESCRIPTION_LENGTH} caracteres).`;
  }
  if (!category || category.length > 80) {
    fieldErrors.category = "Selecciona o escribe una categoría.";
  }

  const cost = parseStrictNumber(input.cost);
  if (cost === null || cost < 0) {
    fieldErrors.cost = "El costo unitario debe ser un número mayor o igual a cero.";
  }

  const retailPrice = parseStrictNumber(input.retailPrice);
  if (retailPrice === null || retailPrice <= 0) {
    fieldErrors.retailPrice = "El precio detal debe ser mayor que cero.";
  }

  const wholesalePrice = parseStrictNumber(input.wholesalePrice);
  if (wholesalePrice === null || wholesalePrice <= 0) {
    fieldErrors.wholesalePrice = "El precio mayorista debe ser mayor que cero.";
  }

  const wholesaleMinEmpty =
    input.wholesaleMinimum === undefined ||
    input.wholesaleMinimum === null ||
    (typeof input.wholesaleMinimum === "string" && input.wholesaleMinimum.trim() === "");
  const wholesaleMinimum = wholesaleMinEmpty ? 1 : parseStrictNumber(input.wholesaleMinimum);
  if (
    wholesaleMinimum === null ||
    !Number.isInteger(wholesaleMinimum) ||
    wholesaleMinimum < 1
  ) {
    fieldErrors.wholesaleMinimum = "La cantidad mínima mayorista debe ser un entero mayor o igual a 1.";
  }

  const initialStock = input.isEdit ? 0 : parseStrictNumber(input.initialStock ?? 0);
  if (initialStock === null || !Number.isInteger(initialStock) || initialStock < 0) {
    fieldErrors.initialStock = "El stock inicial debe ser un entero mayor o igual a 0.";
  }

  const imageUrl = imageUrlRaw ? imageUrlRaw : null;
  if (imageUrlRaw === "__INVALID__" || !isValidProductImageUrl(imageUrl)) {
    fieldErrors.imageUrl = "Ingresa una URL de imagen válida (http://, https:// o ruta local /...).";
  }

  const active = typeof input.active === "boolean" ? input.active : true;

  const normalizedTiers: WholesaleTierInput[] = [];
  if (input.tiers !== undefined && input.tiers !== null) {
    if (!Array.isArray(input.tiers)) {
      fieldErrors.tiers = "Las escalas mayoristas tienen un formato inválido.";
    } else {
      const seenQty = new Set<number>();
      for (let i = 0; i < input.tiers.length; i++) {
        const rawTier = input.tiers[i] as Record<string, unknown> | null;
        if (!rawTier || typeof rawTier !== "object") {
          fieldErrors.tiers = `Escala #${i + 1}: formato inválido.`;
          break;
        }
        const qty = parseStrictNumber(rawTier.minimumQuantity);
        const price = parseStrictNumber(rawTier.unitPrice);
        if (qty === null || !Number.isInteger(qty) || qty < 1) {
          fieldErrors.tiers = `Escala #${i + 1}: la cantidad mínima debe ser un entero mayor que cero.`;
          break;
        }
        if (price === null || price <= 0) {
          fieldErrors.tiers = `Escala #${i + 1}: el precio unitario debe ser mayor que cero.`;
          break;
        }
        if (seenQty.has(qty)) {
          fieldErrors.tiers = `La cantidad mínima ${qty} está repetida en las escalas.`;
          break;
        }
        seenQty.add(qty);
        normalizedTiers.push({ minimumQuantity: qty, unitPrice: Math.round(price * 100) / 100 });
      }

      if (!fieldErrors.tiers) {
        normalizedTiers.sort((a, b) => a.minimumQuantity - b.minimumQuantity);
        for (let i = 1; i < normalizedTiers.length; i++) {
          if (normalizedTiers[i].unitPrice > normalizedTiers[i - 1].unitPrice) {
            fieldErrors.tiers = `La escala desde ${normalizedTiers[i].minimumQuantity} und. no puede tener un precio mayor que la escala anterior (${normalizedTiers[i - 1].minimumQuantity} und.).`;
            break;
          }
        }
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    const firstMsg = Object.values(fieldErrors)[0];
    return { ok: false, fieldErrors, error: firstMsg };
  }

  return {
    ok: true,
    item: {
      sku,
      name,
      description,
      category,
      cost: Math.round(cost! * 100) / 100,
      retailPrice: Math.round(retailPrice! * 100) / 100,
      wholesalePrice: Math.round(wholesalePrice! * 100) / 100,
      wholesaleMinimum: normalizedTiers.length > 0 ? wholesaleMinimum! : 1,
      initialStock: initialStock!,
      imageUrl,
      active,
      tiers: normalizedTiers,
    },
  };
}

function isRowEmpty(row: XlsxCellValue[] | undefined): boolean {
  if (!row || row.length === 0) return true;
  return row.every((cell) => sanitizeText(cell) === "");
}

type HeaderDetectionResult =
  | { ok: true; rowIndex: number; colOffset: number }
  | { ok: false; reason: "missing" | "duplicate" };

/**
 * Localiza la fila exacta de encabezados dentro de una hoja (p. ej. fila 7 desde columna B
 * en la plantilla oficial, o fila 1 desde columna A).
 * - Exige coincidencia exacta y contigua de todos los encabezados esperados sin celdas extra.
 * - Rechaza encabezados duplicados o una segunda tabla más abajo.
 * - Solo acepta la fila de encabezados dentro de las primeras 25 filas de la hoja.
 */
function findHeaderRow(
  sheet: XlsxCellValue[][],
  expected: readonly string[]
): HeaderDetectionResult {
  const MAX_HEADER_SEARCH_ROW = 25;
  let found: { rowIndex: number; colOffset: number } | null = null;

  for (let r = 0; r < sheet.length; r++) {
    const row = sheet[r];
    if (isRowEmpty(row)) continue;

    const firstNonEmptyCol = row.findIndex((cell) => sanitizeText(cell) !== "");
    if (firstNonEmptyCol === -1) continue;

    const sliceMatches = expected.every(
      (header, idx) => sanitizeText(row[firstNonEmptyCol + idx]).toLowerCase() === header
    );
    const hasTrailingNonEmpty = row
      .slice(firstNonEmptyCol + expected.length)
      .some((cell) => sanitizeText(cell) !== "");

    if (sliceMatches && !hasTrailingNonEmpty) {
      if (found !== null) {
        return { ok: false, reason: "duplicate" };
      }
      if (r >= MAX_HEADER_SEARCH_ROW) {
        return { ok: false, reason: "missing" };
      }
      found = { rowIndex: r, colOffset: firstNonEmptyCol };
    }
  }

  if (!found) {
    return { ok: false, reason: "missing" };
  }
  return { ok: true, rowIndex: found.rowIndex, colOffset: found.colOffset };
}

/**
 * Valida completamente un libro Excel oficial de ATEM (hojas "Productos" y "Escalas")
 * sin modificar la base de datos. Ignora la hoja "Instrucciones" y filas vacías formateadas.
 */
export function validateWorkbookImport(
  workbook: XlsxWorkbookData,
  existingSkus: Set<string>
): ImportPreviewResult {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];

  const productsSheet = workbook["Productos"];
  const tiersSheet = workbook["Escalas"];

  if (!productsSheet) {
    errors.push({
      sheet: "Archivo",
      row: 1,
      sku: null,
      message: 'Falta la hoja obligatoria "Productos" en el archivo Excel.',
    });
  }
  if (!tiersSheet) {
    errors.push({
      sheet: "Archivo",
      row: 1,
      sku: null,
      message: 'Falta la hoja obligatoria "Escalas" en el archivo Excel.',
    });
  }

  if (!productsSheet || !tiersSheet) {
    return {
      totalRows: 0,
      validProducts: 0,
      newCount: 0,
      updateCount: 0,
      errorRowsCount: errors.length,
      validTiersCount: 0,
      errors,
      warnings,
      items: [],
    };
  }

  const productHeader = findHeaderRow(productsSheet, PRODUCT_HEADERS);
  if (!productHeader.ok) {
    errors.push({
      sheet: "Productos",
      row: 1,
      sku: null,
      message:
        productHeader.reason === "duplicate"
          ? 'Se encontraron encabezados duplicados en la hoja "Productos". Usa una sola tabla oficial.'
          : `Encabezados inválidos o faltantes en la hoja "Productos". Deben ser exactamente: ${PRODUCT_HEADERS.join(", ")}.`,
    });
  }

  const tierHeader = findHeaderRow(tiersSheet, TIER_HEADERS);
  if (!tierHeader.ok) {
    errors.push({
      sheet: "Escalas",
      row: 1,
      sku: null,
      message:
        tierHeader.reason === "duplicate"
          ? 'Se encontraron encabezados duplicados en la hoja "Escalas". Usa una sola tabla oficial.'
          : `Encabezados inválidos o faltantes en la hoja "Escalas". Deben ser exactamente: ${TIER_HEADERS.join(", ")}.`,
    });
  }

  if (!productHeader.ok || !tierHeader.ok) {
    return {
      totalRows: 0,
      validProducts: 0,
      newCount: 0,
      updateCount: 0,
      errorRowsCount: errors.length,
      validTiersCount: 0,
      errors,
      warnings,
      items: [],
    };
  }

  const nonEmptyProductEntries: { excelRow: number; row: XlsxCellValue[] }[] = [];
  for (let r = productHeader.rowIndex + 1; r < productsSheet.length; r++) {
    const row = productsSheet[r];
    if (isRowEmpty(row)) continue;
    nonEmptyProductEntries.push({ excelRow: r + 1, row });
  }

  if (nonEmptyProductEntries.length > MAX_IMPORT_ROWS) {
    errors.push({
      sheet: "Productos",
      row: productHeader.rowIndex + 1,
      sku: null,
      message: `El archivo supera el límite máximo permitido de ${MAX_IMPORT_ROWS} filas.`,
    });
    return {
      totalRows: nonEmptyProductEntries.length,
      validProducts: 0,
      newCount: 0,
      updateCount: 0,
      errorRowsCount: 1,
      validTiersCount: 0,
      errors,
      warnings,
      items: [],
    };
  }

  const seenSkus = new Set<string>();
  const normalizedBySku = new Map<string, NormalizedProductItem>();
  const errorRowKeys = new Set<string>();
  let newCount = 0;
  let updateCount = 0;

  const pushError = (sheet: "Productos" | "Escalas", row: number, sku: string | null, msg: string) => {
    const prefix = sku ? `Fila ${row} — ${sku}: ` : `Fila ${row}: `;
    errors.push({ sheet, row, sku, message: `${prefix}${msg}` });
    errorRowKeys.add(`${sheet}:${row}`);
  };

  const pOff = productHeader.colOffset;

  for (const { excelRow, row } of nonEmptyProductEntries) {
    const sku = sanitizeText(row[pOff + 0]).toUpperCase();
    const name = sanitizeText(row[pOff + 1]);
    const description = sanitizeText(row[pOff + 2]);
    const category = sanitizeText(row[pOff + 3]);
    const costRaw = row[pOff + 4];
    const retailRaw = row[pOff + 5];
    const wholesaleRaw = row[pOff + 6];
    const minWholesaleRaw = row[pOff + 7];
    const stockRaw = row[pOff + 8];
    const imageUrlRaw = sanitizeText(row[pOff + 9]);
    const activeRaw = sanitizeText(row[pOff + 10]).toUpperCase();

    const rowHasStartError = errors.length;

    if (!sku) {
      pushError("Productos", excelRow, null, "referencia está vacía.");
    } else if (sku.length > 64) {
      pushError("Productos", excelRow, sku, "referencia supera los 64 caracteres.");
    } else if (seenSkus.has(sku)) {
      pushError("Productos", excelRow, sku, "referencia duplicada dentro del archivo Excel.");
    } else {
      seenSkus.add(sku);
    }

    if (!name) {
      pushError("Productos", excelRow, sku || null, "nombre está vacío.");
    } else if (name.length > 160) {
      pushError("Productos", excelRow, sku || null, "nombre supera los 160 caracteres.");
    }

    if (!description) {
      pushError("Productos", excelRow, sku || null, "descripcion está vacía.");
    } else if (description.length > MAX_DESCRIPTION_LENGTH) {
      pushError(
        "Productos",
        excelRow,
        sku || null,
        `descripcion supera el máximo de ${MAX_DESCRIPTION_LENGTH} caracteres.`
      );
    }

    if (!category) {
      pushError("Productos", excelRow, sku || null, "categoria está vacía.");
    } else if (category.length > 80) {
      pushError("Productos", excelRow, sku || null, "categoria supera los 80 caracteres.");
    }

    const cost = parseStrictNumber(costRaw);
    if (cost === null) {
      pushError("Productos", excelRow, sku || null, "costo_unitario debe ser un valor numérico.");
    } else if (cost < 0) {
      pushError("Productos", excelRow, sku || null, "costo_unitario no puede ser negativo.");
    }

    const retailPrice = parseStrictNumber(retailRaw);
    if (retailPrice === null || retailPrice <= 0) {
      pushError("Productos", excelRow, sku || null, "precio_detal debe ser un número mayor que cero.");
    }

    const wholesalePrice = parseStrictNumber(wholesaleRaw);
    if (wholesalePrice === null || wholesalePrice <= 0) {
      pushError(
        "Productos",
        excelRow,
        sku || null,
        "precio_mayorista debe ser un número mayor que cero."
      );
    }

    const minWholesaleEmpty =
      minWholesaleRaw === undefined ||
      minWholesaleRaw === null ||
      (typeof minWholesaleRaw === "string" && minWholesaleRaw.trim() === "");
    const wholesaleMinimum = minWholesaleEmpty ? 1 : parseStrictNumber(minWholesaleRaw);
    if (wholesaleMinimum === null || !Number.isInteger(wholesaleMinimum) || wholesaleMinimum < 1) {
      pushError(
        "Productos",
        excelRow,
        sku || null,
        "minimo_mayorista debe ser un número entero mayor o igual a 1."
      );
    }

    const initialStock = parseStrictNumber(stockRaw);
    if (initialStock === null || !Number.isInteger(initialStock) || initialStock < 0) {
      pushError(
        "Productos",
        excelRow,
        sku || null,
        "stock_inicial debe ser un número entero mayor o igual a 0."
      );
    }

    const imageUrl = imageUrlRaw || null;
    if (!isValidProductImageUrl(imageUrl)) {
      pushError(
        "Productos",
        excelRow,
        sku || null,
        "imagen_url no es una URL válida (usa https://, http:// o déjala vacía)."
      );
    }

    let active: boolean | null = null;
    if (activeRaw === "SI" || activeRaw === "SÍ") active = true;
    else if (activeRaw === "NO") active = false;
    else {
      pushError("Productos", excelRow, sku || null, 'activo debe ser exactamente "SI" o "NO".');
    }

    if (errors.length === rowHasStartError && sku && active !== null) {
      const exists = existingSkus.has(sku);
      if (exists) {
        updateCount += 1;
        warnings.push({
          sheet: "Productos",
          row: excelRow,
          sku,
          message: `Fila ${excelRow} — ${sku}: La referencia ya existe. Se actualizará su información, pero el inventario actual no será modificado.`,
        });
      } else {
        newCount += 1;
      }

      normalizedBySku.set(sku, {
        sku,
        name,
        description,
        category,
        cost: Math.round(cost! * 100) / 100,
        retailPrice: Math.round(retailPrice! * 100) / 100,
        wholesalePrice: Math.round(wholesalePrice! * 100) / 100,
        wholesaleMinimum: wholesaleMinimum!,
        initialStock: initialStock!,
        imageUrl,
        active,
        tiers: [],
      });
    }
  }

  // Validación de la hoja "Escalas" (solo filas no vacías posteriores a los encabezados).
  const tierSeenBySku = new Map<string, Set<number>>();
  let validTiersCount = 0;
  const tOff = tierHeader.colOffset;

  for (let r = tierHeader.rowIndex + 1; r < tiersSheet.length; r++) {
    const row = tiersSheet[r];
    if (isRowEmpty(row)) continue;
    const excelRow = r + 1;

    const sku = sanitizeText(row[tOff + 0]).toUpperCase();
    const minQty = parseStrictNumber(row[tOff + 1]);
    const unitPrice = parseStrictNumber(row[tOff + 2]);
    const beforeErrs = errors.length;

    if (!sku) {
      pushError("Escalas", excelRow, null, "referencia está vacía.");
    } else if (!seenSkus.has(sku)) {
      pushError(
        "Escalas",
        excelRow,
        sku,
        'la referencia no existe en la hoja "Productos" de este archivo.'
      );
    }

    if (minQty === null || !Number.isInteger(minQty) || minQty < 1) {
      pushError(
        "Escalas",
        excelRow,
        sku || null,
        "cantidad_minima debe ser un entero mayor que cero."
      );
    }

    if (unitPrice === null || unitPrice <= 0) {
      pushError(
        "Escalas",
        excelRow,
        sku || null,
        "precio_unitario de escala debe ser un número mayor que cero."
      );
    }

    if (errors.length === beforeErrs && sku && minQty !== null && unitPrice !== null) {
      const seenQty = tierSeenBySku.get(sku) ?? new Set<number>();
      if (seenQty.has(minQty)) {
        pushError(
          "Escalas",
          excelRow,
          sku,
          `cantidad_minima ${minQty} está duplicada para esta referencia.`
        );
      } else {
        seenQty.add(minQty);
        tierSeenBySku.set(sku, seenQty);
        const target = normalizedBySku.get(sku);
        if (target) {
          target.tiers.push({
            minimumQuantity: minQty,
            unitPrice: Math.round(unitPrice * 100) / 100,
          });
          validTiersCount += 1;
        }
      }
    }
  }

  // Ordena escalas de menor a mayor y valida que una escala mayor no suba de precio.
  for (const item of normalizedBySku.values()) {
    item.tiers.sort((a, b) => a.minimumQuantity - b.minimumQuantity);
    if (item.tiers.length === 0) item.wholesaleMinimum = 1;
    for (let i = 1; i < item.tiers.length; i++) {
      if (item.tiers[i].unitPrice > item.tiers[i - 1].unitPrice) {
        errors.push({
          sheet: "Escalas",
          row: 0,
          sku: item.sku,
          message: `${item.sku}: la escala desde ${item.tiers[i].minimumQuantity} und. no puede tener un precio mayor que la escala de ${item.tiers[i - 1].minimumQuantity} und.`,
        });
        errorRowKeys.add(`Escalas:order:${item.sku}`);
      }
    }
  }

  return {
    totalRows: nonEmptyProductEntries.length,
    validProducts: normalizedBySku.size,
    newCount,
    updateCount,
    errorRowsCount: errorRowKeys.size,
    validTiersCount,
    errors,
    warnings,
    items: Array.from(normalizedBySku.values()),
  };
}

/**
 * Proyecta un producto del catálogo privado garantizando separación estricta Detal/Mayorista
 * y asegurando que el costo unitario jamás salga al navegador del cliente.
 */
export function sanitizePortalProduct(
  product: {
    id: string;
    sku: string;
    name: string;
    description: string | null;
    imageUrl: string;
    categoryName: string;
    cost: number;
    retailPrice: number;
    wholesalePrice: number;
    wholesaleMinimum: number;
    available: number;
    tiers: { minQty: number; unitPrice: number }[];
  },
  channel: "retail" | "wholesale"
) {
  if (channel === "retail") {
    return {
      id: product.id,
      sku: product.sku,
      name: product.name,
      description: product.description,
      imageUrl: product.imageUrl,
      categoryName: product.categoryName,
      price: product.retailPrice,
      available: product.available,
      wholesaleMinimum: null,
      tiers: [] as { minQty: number; unitPrice: number }[],
    };
  }
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description,
    imageUrl: product.imageUrl,
    categoryName: product.categoryName,
    price: product.wholesalePrice,
    available: product.available,
    wholesaleMinimum: product.wholesaleMinimum,
    tiers: product.tiers,
  };
}
