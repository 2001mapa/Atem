import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { validateSingleProductInput, validateWorkbookImport } from "./import-validator.ts";
import {
  clampQuantity,
  isQuantityInRange,
  resolveProductMinimum,
  resolveUnitPrice,
  wholesaleCartUnitsRemaining,
} from "../portal/pricing.ts";
import {
  isBeadCategory,
  isCatalogProductVisibleForChannel,
} from "../portal/catalog-visibility.ts";

test("1. Producto normal: default de creación (vacío/omitido) = 1 y permite cantidad 1 hasta stock", () => {
  const resOmitted = validateSingleProductInput({
    sku: "QA-NORM-1",
    name: "Arete normal",
    description: "Descripción de prueba",
    category: "Aretes",
    cost: 20000,
    retailPrice: 70000,
    wholesalePrice: 45000,
    initialStock: 10,
  });
  assert.equal(resOmitted.ok, true);
  if (resOmitted.ok) {
    assert.equal(resOmitted.item.wholesaleMinimum, 1);
  }

  const resEmptyStr = validateSingleProductInput({
    sku: "QA-NORM-2",
    name: "Cadena normal",
    description: "Descripción de prueba",
    category: "Cadenas",
    cost: 30000,
    retailPrice: 90000,
    wholesalePrice: 60000,
    wholesaleMinimum: "   ",
    initialStock: 5,
  });
  assert.equal(resEmptyStr.ok, true);
  if (resEmptyStr.ok) {
    assert.equal(resEmptyStr.item.wholesaleMinimum, 1);
  }

  assert.equal(clampQuantity(1, 1, 10), 1);
  assert.equal(isQuantityInRange(1, 1, 10), true);
  assert.equal(isQuantityInRange(10, 1, 10), true);
});

test("2. Producto volumétrico (balín): conserva su mínimo configurado y recalcula escalas correctamente", () => {
  const res = validateSingleProductInput({
    sku: "QA-VIS-BALIN",
    name: "Balín 4mm",
    description: "Balín calibrado",
    category: "Insumos",
    cost: 1400,
    retailPrice: 4500,
    wholesalePrice: 3200,
    wholesaleMinimum: 12,
    initialStock: 120,
    tiers: [
      { minimumQuantity: 12, unitPrice: 3200 },
      { minimumQuantity: 50, unitPrice: 2800 },
      { minimumQuantity: 100, unitPrice: 2400 },
    ],
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.item.wholesaleMinimum, 12);
    assert.equal(res.item.tiers.length, 3);
  }

  const tiers = [
    { minQty: 12, unitPrice: 3200 },
    { minQty: 50, unitPrice: 2800 },
    { minQty: 100, unitPrice: 2400 },
  ];
  assert.equal(isQuantityInRange(11, 12, 120), false);
  assert.equal(isQuantityInRange(12, 12, 120), true);
  assert.equal(resolveUnitPrice({ channel: "wholesale", basePrice: 3200, quantity: 12, tiers }), 3200);
  assert.equal(resolveUnitPrice({ channel: "wholesale", basePrice: 3200, quantity: 50, tiers }), 2800);
  assert.equal(resolveUnitPrice({ channel: "wholesale", basePrice: 3200, quantity: 100, tiers }), 2400);
});

test("3. Cantidad 0 y superar stock son rechazados", () => {
  // Validación de cantidad 0 en selector/rango
  assert.equal(isQuantityInRange(0, 1, 10), false);
  assert.equal(isQuantityInRange(-2, 1, 10), false);
  assert.equal(clampQuantity(0, 1, 10), 1);

  // Validación de mínimo 0 en producto
  const badMin = validateSingleProductInput({
    sku: "BAD-MIN",
    name: "Producto inválido",
    description: "Desc",
    category: "Anillos",
    cost: 10000,
    retailPrice: 30000,
    wholesalePrice: 20000,
    wholesaleMinimum: 0,
    initialStock: 5,
  });
  assert.equal(badMin.ok, false);

  // Superar stock máximo
  assert.equal(isQuantityInRange(3, 1, 2), false);
  assert.equal(clampQuantity(5, 1, 2), 2);
});

test("4. Importación Excel: producto normal queda en 1 y una referencia con escalas conserva su mínimo", () => {
  const workbook = {
    Productos: [
      [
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
      ],
      [
        "IMP-NORM-1",
        "Aretes Importados",
        "Descripción normal",
        "Aretes",
        25000,
        75000,
        50000,
        "",
        15,
        "",
        "SI",
      ],
      [
        "IMP-BALIN-1",
        "Balín Importado",
        "Descripción balín",
        "Insumos",
        1200,
        4000,
        2900,
        12,
        200,
        "",
        "SI",
      ],
    ],
    Escalas: [
      ["referencia", "cantidad_minima", "precio_unitario"],
      ["IMP-BALIN-1", 12, 2900],
      ["IMP-BALIN-1", 50, 2500],
    ],
  };

  const preview = validateWorkbookImport(workbook, new Set());
  assert.equal(preview.errorRowsCount, 0);
  assert.equal(preview.validProducts, 2);

  const normalItem = preview.items.find((i) => i.sku === "IMP-NORM-1");
  const balinItem = preview.items.find((i) => i.sku === "IMP-BALIN-1");
  assert.equal(normalItem?.wholesaleMinimum, 1);
  assert.equal(balinItem?.wholesaleMinimum, 12);
  assert.equal(balinItem?.tiers.length, 2);
});

test("5. Servidor, migración y cliente aplican mínimo global de 4 y conservan mínimos por escala", () => {
  const rpcSql = fs.readFileSync(
    path.join(process.cwd(), "supabase", "migrations", "202612020008_fix_cart_ambiguous_columns.sql"),
    "utf8"
  );
  const cartTs = fs.readFileSync(path.join(process.cwd(), "lib", "portal", "cart.ts"), "utf8");
  const catalogClient = fs.readFileSync(
    path.join(process.cwd(), "app", "catalogo", "PortalCatalogClient.tsx"),
    "utf8"
  );
  const submitRoute = fs.readFileSync(
    path.join(process.cwd(), "app", "api", "portal", "cart", "submit", "route.ts"),
    "utf8"
  );
  const migration = fs.readFileSync(
    path.join(process.cwd(), "supabase", "migrations", "202612050019_wholesale_cart_minimum.sql"),
    "utf8"
  );

  assert.ok(rpcSql.includes("if p_quantity < v_product.wholesale_minimum then"));
  assert.ok(rpcSql.includes("raise exception 'WHOLESALE_MINIMUM_NOT_MET'"));
  assert.ok(cartTs.includes('session.channel === "wholesale" ? (info?.wholesaleMinimum ?? 1) : null'));
  assert.ok(catalogClient.includes("resolveProductMinimum"));
  assert.ok(catalogClient.includes("wholesaleCartUnitsRemaining"));
  assert.ok(submitRoute.includes("WHOLESALE_CART_MINIMUM_UNITS"));
  assert.ok(migration.includes("v_total_units < 4"));
  assert.ok(migration.includes("WHOLESALE_CART_MINIMUM_NOT_MET"));
  assert.ok(migration.includes("ppt.product_id = p.id"));
  assert.equal(migration.includes("ppt.organization_id"), false);
  assert.equal(resolveProductMinimum({ channel: "wholesale", wholesaleMinimum: 6, tiers: [] }), 1);
  assert.equal(wholesaleCartUnitsRemaining(3), 1);
  assert.equal(wholesaleCartUnitsRemaining(4), 0);
});

test("6. Catálogo exige imagen y existencias, y Balines es exclusivo de Mayorista", () => {
  assert.equal(isBeadCategory("Balín"), true);
  assert.equal(isBeadCategory("BALINES"), true);
  assert.equal(isBeadCategory("Pulseras"), false);

  const bead = { categoryName: "Balines", imageUrl: "https://cdn.test/balin.webp", available: 20 };
  assert.equal(isCatalogProductVisibleForChannel({ ...bead, channel: "retail" }), false);
  assert.equal(isCatalogProductVisibleForChannel({ ...bead, channel: "wholesale" }), true);

  const bracelet = {
    categoryName: "Pulseras",
    imageUrl: "https://cdn.test/pulsera.webp",
    available: 2,
  };
  assert.equal(isCatalogProductVisibleForChannel({ ...bracelet, channel: "retail" }), true);
  assert.equal(
    isCatalogProductVisibleForChannel({ ...bracelet, channel: "retail", imageUrl: null }),
    false
  );
  assert.equal(
    isCatalogProductVisibleForChannel({ ...bracelet, channel: "wholesale", available: 0 }),
    false
  );
});
