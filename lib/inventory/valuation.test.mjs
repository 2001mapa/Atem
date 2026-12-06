import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { computeAvailableUnits, computeInventorySummary } from "./valuation.ts";

const ROOT = path.resolve(process.cwd());

function readWorkspaceFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("1. Inventario vacío produce todos los valores en cero sin NaN", () => {
  const summary = computeInventorySummary([]);
  assert.deepEqual(summary, {
    totalCount: 0,
    activeCount: 0,
    availableUnits: 0,
    reservedUnits: 0,
    costCapital: 0,
    retailPotentialValue: 0,
    wholesalePotentialValue: 0,
    retailPotentialGrossProfit: 0,
    wholesalePotentialGrossProfit: 0,
    lowStockCount: 0,
  });
});

test("2. Las unidades reservadas no se incluyen en el disponible ni en la valoración", () => {
  const summary = computeInventorySummary([
    {
      active: true,
      trackInventory: true,
      onHand: 15,
      reserved: 5,
      cost: 10000,
      retailPrice: 25000,
      wholesalePrice: 18000,
    },
  ]);

  assert.equal(summary.availableUnits, 10);
  assert.equal(summary.reservedUnits, 5);
  assert.equal(summary.costCapital, 100000);
  assert.equal(summary.retailPotentialValue, 250000);
  assert.equal(summary.wholesalePotentialValue, 180000);
});

test("3. Productos inactivos no se incluyen en los indicadores principales", () => {
  const summary = computeInventorySummary([
    {
      active: true,
      trackInventory: true,
      onHand: 4,
      reserved: 1,
      cost: 20000,
      retailPrice: 50000,
      wholesalePrice: 35000,
    },
    {
      active: false,
      trackInventory: true,
      onHand: 100,
      reserved: 2,
      cost: 99000,
      retailPrice: 200000,
      wholesalePrice: 150000,
    },
  ]);

  assert.equal(summary.totalCount, 2);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.availableUnits, 3);
  assert.equal(summary.reservedUnits, 1);
  assert.equal(summary.costCapital, 60000);
  assert.equal(summary.retailPotentialValue, 150000);
  assert.equal(summary.wholesalePotentialValue, 105000);
  assert.equal(summary.lowStockCount, 0);
});

test("4-7. Calcula capital al costo, valor Detal, valor Mayorista y utilidades potenciales con redondeo coherente", () => {
  const summary = computeInventorySummary([
    {
      active: true,
      trackInventory: true,
      onHand: 10,
      reserved: 2, // 8 disponibles
      cost: 12500.5,
      retailPrice: 30000.25,
      wholesalePrice: 22000,
    },
    {
      active: true,
      trackInventory: true,
      onHand: 2,
      reserved: 0, // 2 disponibles (stock bajo)
      cost: 5000,
      retailPrice: 14000,
      wholesalePrice: 10000,
    },
  ]);

  // Product 1: 8 * 12500.5 = 100004; Product 2: 2 * 5000 = 10000 => 110004
  assert.equal(summary.availableUnits, 10);
  assert.equal(summary.costCapital, 110004);
  // Product 1: 8 * 30000.25 = 240002; Product 2: 2 * 14000 = 28000 => 268002
  assert.equal(summary.retailPotentialValue, 268002);
  // Product 1: 8 * 22000 = 176000; Product 2: 2 * 10000 = 20000 => 196000
  assert.equal(summary.wholesalePotentialValue, 196000);
  assert.equal(summary.retailPotentialGrossProfit, 157998);
  assert.equal(summary.wholesalePotentialGrossProfit, 85996);
  assert.equal(summary.lowStockCount, 1);
});

test("8. Nunca produce valores negativos si reserved >= on_hand o entradas inválidas", () => {
  assert.equal(computeAvailableUnits(5, 8), 0);
  assert.equal(computeAvailableUnits(5, 5), 0);
  assert.equal(computeAvailableUnits(Number.NaN, 3), 0);

  const summary = computeInventorySummary([
    {
      active: true,
      trackInventory: true,
      onHand: 5,
      reserved: 9,
      cost: 10000,
      retailPrice: 20000,
      wholesalePrice: 15000,
    },
    {
      active: true,
      trackInventory: true,
      onHand: Number.NaN,
      reserved: -2,
      cost: -500,
      retailPrice: Number.NaN,
      wholesalePrice: Number.POSITIVE_INFINITY,
    },
  ]);

  assert.equal(summary.availableUnits, 0);
  assert.equal(summary.costCapital, 0);
  assert.equal(summary.retailPotentialValue, 0);
  assert.equal(summary.wholesalePotentialValue, 0);
  assert.equal(summary.retailPotentialGrossProfit, 0);
  assert.equal(summary.wholesalePotentialGrossProfit, 0);
});

test("9. Las escalas mayoristas no alteran la valoración base en API ni dominio", () => {
  const apiSource = readWorkspaceFile("app/api/admin/products/route.ts");
  assert.equal(apiSource.includes("computeInventorySummary(valuationInputs)"), true);
  assert.equal(apiSource.includes("wholesalePrice,"), true);
  assert.equal(apiSource.includes("cache-control"), true);
  assert.equal(apiSource.includes("no-store"), true);

  // Aunque existan propiedades extra (como tiers con precio menor), computeInventorySummary usa wholesalePrice base.
  const productWithTiers = {
    active: true,
    trackInventory: true,
    onHand: 100,
    reserved: 0,
    cost: 1000,
    retailPrice: 3000,
    wholesalePrice: 2000,
    tiers: [{ minimumQuantity: 50, unitPrice: 1200 }],
  };
  const summary = computeInventorySummary([productWithTiers]);
  assert.equal(summary.wholesalePotentialValue, 200000);
  assert.equal(summary.wholesalePotentialGrossProfit, 100000);
});

test("10. Los costos y utilidades no aparecen en rutas ni componentes del portal público", () => {
  const portalFiles = [
    "app/catalogo/page.tsx",
    "app/catalogo/PortalCatalogClient.tsx",
    "app/api/portal/cart/route.ts",
    "app/api/portal/orders/route.ts",
    "lib/portal/cart.ts",
    "lib/portal/orders.ts",
  ];

  for (const relPath of portalFiles) {
    const content = readWorkspaceFile(relPath);
    assert.equal(
      /\b(costCapital|retailPotentialValue|wholesalePotentialValue|retailPotentialGrossProfit|wholesalePotentialGrossProfit|average_cost|unit_cost_snapshot)\b/.test(
        content
      ),
      false,
      `El archivo del portal ${relPath} no debe exponer métricas de costo o utilidad`
    );
    assert.equal(
      /\bcost\b\s*:/.test(content),
      false,
      `El archivo del portal ${relPath} no debe serializar campo cost`
    );
  }
});
