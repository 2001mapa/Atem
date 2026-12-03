import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canAccessOrganizationProduct,
  canManageInventory,
  PRODUCT_HEADERS,
  sanitizePortalProduct,
  TIER_HEADERS,
  validateWorkbookImport,
} from "./import-validator.ts";
import { buildXlsxBuffer, parseXlsxBuffer } from "./xlsx.ts";

function makeWorkbook(productRows, tierRows = [], options = {}) {
  const leadRows = options.leadRows ?? 0;
  const colOffset = options.colOffset ?? 0;
  const pad = (row) => (colOffset > 0 ? [...Array(colOffset).fill(null), ...row] : row);
  const blankRows = Array.from({ length: leadRows }, () => []);

  const buf = buildXlsxBuffer([
    { name: "Instrucciones", rows: [["Guía de uso ATEM"], ["No importar esta hoja"]] },
    {
      name: "Productos",
      rows: [...blankRows, pad([...PRODUCT_HEADERS]), ...productRows.map(pad)],
    },
    {
      name: "Escalas",
      rows: [...blankRows, pad([...TIER_HEADERS]), ...tierRows.map(pad)],
    },
  ]);
  return parseXlsxBuffer(buf);
}

const VALID_ROW = [
  "ARR-1001",
  "Argollas Brisa 18k",
  "Argollas en oro laminado 18k con cierre clic seguro. Venta por par.",
  "Aretes",
  48000,
  89000,
  68000,
  2,
  10,
  "",
  "SI",
];

test("official descriptive template in public/templates is byte-for-byte identical to outputs", () => {
  const officialBuf = readFileSync(
    "outputs/atem-catalogo-2026-12-02/Plantilla_Carga_Catalogo_ATEM.xlsx"
  );
  const publicBuf = readFileSync("public/templates/Plantilla_Carga_Catalogo_ATEM.xlsx");
  assert.equal(Buffer.compare(officialBuf, publicBuf), 0);
});

test("reads official descriptive template, detects headers on row 7, ignores Instrucciones and empty rows, and recognizes all 4 examples", () => {
  const buf = readFileSync("public/templates/Plantilla_Carga_Catalogo_ATEM.xlsx");
  const parsed = parseXlsxBuffer(buf);

  assert.ok(parsed["Instrucciones"]);
  assert.ok(parsed["Productos"]);
  assert.ok(parsed["Escalas"]);
  // La plantilla tiene ~200 filas vacías formateadas; no deben contar en totalRows.
  assert.ok(parsed["Productos"].length > 50);

  const preview = validateWorkbookImport(parsed, new Set());
  assert.equal(preview.errors.length, 0);
  assert.equal(preview.totalRows, 4);
  assert.equal(preview.validProducts, 4);
  assert.equal(preview.newCount, 4);
  assert.equal(preview.updateCount, 0);
  assert.equal(preview.validTiersCount, 3);
  assert.deepEqual(
    preview.items.map((item) => item.sku),
    ["ARR-0241", "BAL-0400", "CAD-0148", "TOP-0184"]
  );
  const balin = preview.items.find((i) => i.sku === "BAL-0400");
  assert.equal(balin?.wholesaleMinimum, 50);
  assert.equal(balin?.tiers.length, 3);
});

test("preserves real Excel row numbers in errors when headers are on row 7 and empty rows exist", () => {
  const badRow = [...VALID_ROW];
  badRow[0] = "BAL-9999";
  badRow[6] = 0; // precio_mayorista inválido

  // Headers en fila 7 (leadRows=6), fila 8 válida, fila 9 vacía, fila 10 con error.
  const wb = makeWorkbook([VALID_ROW, [], badRow], [], { leadRows: 6, colOffset: 1 });
  const preview = validateWorkbookImport(wb, new Set());

  assert.equal(preview.totalRows, 2); // No cuenta la fila 9 vacía.
  assert.equal(preview.errors.length, 1);
  assert.equal(preview.errors[0].row, 10);
  assert.ok(preview.errors[0].message.startsWith("Fila 10 — BAL-9999:"));
});

test("rejects modified or duplicated headers", () => {
  const buf = buildXlsxBuffer([
    { name: "Productos", rows: [["sku_malo", "nombre"], ["X-1", "Aretes"]] },
    { name: "Escalas", rows: [[...TIER_HEADERS]] },
  ]);
  const preview = validateWorkbookImport(parseXlsxBuffer(buf), new Set());
  assert.ok(preview.errors.length > 0);
  assert.ok(preview.errors[0].message.includes("Encabezados inválidos"));

  const dupBuf = buildXlsxBuffer([
    {
      name: "Productos",
      rows: [[...PRODUCT_HEADERS], VALID_ROW, [...PRODUCT_HEADERS], VALID_ROW],
    },
    { name: "Escalas", rows: [[...TIER_HEADERS]] },
  ]);
  const dupPreview = validateWorkbookImport(parseXlsxBuffer(dupBuf), new Set());
  assert.ok(dupPreview.errors.some((e) => e.message.includes("duplicados")));
});

test("detects duplicate references within the Excel file", () => {
  const wb = makeWorkbook([VALID_ROW, [...VALID_ROW]], [], { leadRows: 6, colOffset: 1 });
  const preview = validateWorkbookImport(wb, new Set());
  assert.ok(preview.errors.some((e) => e.message.includes("referencia duplicada")));
});

test("marks existing references as updates with warning and does not alter inventory", () => {
  const wb = makeWorkbook([VALID_ROW], [], { leadRows: 6, colOffset: 1 });
  const preview = validateWorkbookImport(wb, new Set(["ARR-1001"]));
  assert.equal(preview.errors.length, 0);
  assert.equal(preview.newCount, 0);
  assert.equal(preview.updateCount, 1);
  assert.ok(
    preview.warnings.some((w) =>
      w.message.includes(
        "La referencia ya existe. Se actualizará su información, pero el inventario actual no será modificado."
      )
    )
  );
});

test("detects duplicate tier quantities and tiers referencing non-existent SKUs", () => {
  const wb = makeWorkbook(
    [VALID_ROW],
    [
      ["ARR-1001", 10, 65000],
      ["ARR-1001", 10, 62000],
      ["NO-EXISTE", 50, 700],
    ],
    { leadRows: 6, colOffset: 1 }
  );
  const preview = validateWorkbookImport(wb, new Set());
  assert.ok(preview.errors.some((e) => e.message.includes("duplicada")));
  assert.ok(preview.errors.some((e) => e.message.includes("NO-EXISTE")));
});

test("detects negative cost, prices, and stock", () => {
  const badRow = [...VALID_ROW];
  badRow[4] = -100;
  badRow[5] = -5000;
  badRow[6] = 0;
  badRow[8] = -2;
  const wb = makeWorkbook([badRow]);
  const preview = validateWorkbookImport(wb, new Set());
  assert.ok(preview.errors.some((e) => e.message.includes("costo_unitario")));
  assert.ok(preview.errors.some((e) => e.message.includes("precio_detal")));
  assert.ok(preview.errors.some((e) => e.message.includes("precio_mayorista")));
  assert.ok(preview.errors.some((e) => e.message.includes("stock_inicial")));
});

test("validates activo SI/NO strictly", () => {
  const noRow = [...VALID_ROW];
  noRow[0] = "ARR-1002";
  noRow[10] = "NO";
  const badRow = [...VALID_ROW];
  badRow[0] = "ARR-1003";
  badRow[10] = "TRUE";

  const okPreview = validateWorkbookImport(makeWorkbook([VALID_ROW, noRow]), new Set());
  assert.equal(okPreview.errors.length, 0);
  assert.equal(okPreview.items[0].active, true);
  assert.equal(okPreview.items[1].active, false);

  const badPreview = validateWorkbookImport(makeWorkbook([badRow]), new Set());
  assert.ok(badPreview.errors.some((e) => e.message.includes('"SI" o "NO"')));
});

test("enforces organization isolation and role permissions (viewer vs owner/admin/operator)", () => {
  assert.equal(canAccessOrganizationProduct("org-a", "org-a"), true);
  assert.equal(canAccessOrganizationProduct("org-a", "org-b"), false);
  assert.equal(canManageInventory("viewer"), false);
  assert.equal(canManageInventory("operator"), true);
  assert.equal(canManageInventory("admin"), true);
  assert.equal(canManageInventory("owner"), true);
});

test("separates Detal and Mayorista strictly and never exposes cost to the portal", () => {
  const fullProduct = {
    id: "p-1",
    sku: "BAL-4001",
    name: "Balín 4mm",
    description: "Oro laminado 18k",
    imageUrl: "/products/balines-4mm.png",
    categoryName: "Insumos",
    cost: 430,
    retailPrice: 1200,
    wholesalePrice: 780,
    wholesaleMinimum: 50,
    available: 1000,
    tiers: [{ minQty: 200, unitPrice: 700 }],
  };

  const retailView = sanitizePortalProduct(fullProduct, "retail");
  assert.equal(retailView.price, 1200);
  assert.equal(retailView.wholesaleMinimum, null);
  assert.deepEqual(retailView.tiers, []);
  assert.equal("cost" in retailView, false);
  assert.equal("wholesalePrice" in retailView, false);

  const wholesaleView = sanitizePortalProduct(fullProduct, "wholesale");
  assert.equal(wholesaleView.price, 780);
  assert.equal(wholesaleView.wholesaleMinimum, 50);
  assert.equal(wholesaleView.tiers.length, 1);
  assert.equal("cost" in wholesaleView, false);
  assert.equal("retailPrice" in wholesaleView, false);
});
