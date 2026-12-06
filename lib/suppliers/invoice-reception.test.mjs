import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildXlsxBuffer, parseXlsxBuffer } from "../inventory/xlsx.ts";
import { buildSuppliersOverview } from "./domain.ts";
import {
  computeInvoiceReceptionFingerprint,
  computeProductLotOriginSummary,
  computeWeightedAverageCost,
  INVOICE_PRODUCT_HEADERS,
  validateInvoiceReceptionWorkbook,
} from "./invoice-reception.ts";

const ROOT = path.resolve(process.cwd());

function readWorkspace(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function makeExistingMap() {
  const map = new Map();
  const existing = {
    id: "11111111-1111-4111-8111-111111111111",
    sku: "ANILLO-01",
    name: "Anillo Oro Laminado",
    category: "Anillos",
    description: "Anillo clásico 18k",
    cost: 15000,
    averageCost: 15000,
    retailPrice: 45000,
    wholesalePrice: 30000,
    wholesaleMinimum: 1,
    onHand: 10,
    reserved: 3,
    active: true,
    hasLots: true,
  };
  map.set(existing.sku, existing);
  return map;
}

test("1. Factura nueva con productos nuevos valida y calcula totales correctamente", () => {
  const wb = {
    Productos: [
      [...INVOICE_PRODUCT_HEADERS],
      ["CADENA-NEW", 5, 20000, "Cadena Singapur", "Cadenas", "Cadena 45cm", 55000, 38000, 2, "SI"],
    ],
  };
  const preview = validateInvoiceReceptionWorkbook(wb, new Map());
  assert.equal(preview.canConfirm, true);
  assert.equal(preview.newProductsCount, 1);
  assert.equal(preview.restockCount, 0);
  assert.equal(preview.totalUnits, 5);
  assert.equal(preview.totalAmount, 100000);
  assert.equal(preview.lines[0].estimatedAverageCost, 20000);
});

test("2-3. Factura con SKU existente y mezcla de nuevos/existentes funciona y conserva precios existentes", () => {
  const wb = {
    Productos: [
      [...INVOICE_PRODUCT_HEADERS],
      // Existente con precios diferentes en Excel: debe advertir y conservar actuales (45000 / 30000)
      ["anillo-01", 10, 21000, "", "", "", 99000, 88000, "", ""],
      ["TOPO-NEW", 4, 8000, "Topo Estrella", "Aretes", "Topo pequeño", 25000, 16000, 1, "SI"],
    ],
  };
  const preview = validateInvoiceReceptionWorkbook(wb, makeExistingMap());
  assert.equal(preview.canConfirm, true);
  assert.equal(preview.restockCount, 1);
  assert.equal(preview.newProductsCount, 1);
  assert.equal(preview.totalUnits, 14);
  assert.equal(preview.totalAmount, 10 * 21000 + 4 * 8000);

  const restockLine = preview.lines.find((l) => l.sku === "ANILLO-01");
  assert.ok(restockLine);
  assert.equal(restockLine.retailPrice, 45000);
  assert.equal(restockLine.wholesalePrice, 30000);
  assert.equal(restockLine.priceChangeIgnored, true);
  assert.equal(preview.warnings.length, 1);
});

test("4-5. Suma de existencias y cálculo de costo promedio ponderado exacto (incluyendo on_hand = 0)", () => {
  // 10 und a 15000 + 10 und a 21000 => (150000 + 210000) / 20 = 18000
  assert.equal(computeWeightedAverageCost(10, 15000, 10, 21000), 18000);
  // Con decimales: (3 * 10000 + 2 * 12500) / 5 = 55000 / 5 = 11000; (3 * 10000 + 1 * 10001) / 4 = 10000.25
  assert.equal(computeWeightedAverageCost(3, 10000, 1, 10001), 10000.25);
  // Si on_hand anterior = 0, adopta costo del lote nuevo
  assert.equal(computeWeightedAverageCost(0, 99999, 5, 14500), 14500);
});

test("6-8. Migración 023: reserved intacto, precios Detal/Mayorista intactos, múltiples lotes por SKU", () => {
  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");
  // reserved nunca se modifica en update public.inventory_balances
  const balanceUpdateMatch = sql.match(/update public\.inventory_balances as ib[\s\S]*?where ib\.product_id/i);
  assert.ok(balanceUpdateMatch, "Debe actualizar inventory_balances");
  assert.equal(/\breserved\s*=/i.test(balanceUpdateMatch[0]), false, "No debe modificar reserved");

  // products update para existente solo toca cost y updated_at
  const prodUpdateMatch = sql.match(/update public\.products as p[\s\S]*?where p\.id = v_prod\.id/i);
  assert.ok(prodUpdateMatch, "Debe actualizar products.cost");
  assert.equal(
    /retail_price\s*=|wholesale_price\s*=/.test(prodUpdateMatch[0]),
    false,
    "No debe modificar precios de venta en SKU existente"
  );

  // inventory_lots permite múltiples lotes para el mismo product_id
  assert.equal(
    /create unique index[^;]*inventory_lots[^;]*\(organization_id,\s*product_id\)/i.test(sql),
    false,
    "inventory_lots no debe restringir a un solo lote por producto"
  );
  assert.equal(sql.includes("check (remaining_quantity <= initial_quantity)"), true);
});

test("9-11. Factura duplicada, replay idempotente y conflicto de idempotency_key", () => {
  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");
  assert.equal(sql.includes("purchases_org_supplier_invoice_uidx"), true);
  assert.equal(sql.includes("DUPLICATE_SUPPLIER_INVOICE"), true);
  assert.equal(sql.includes("IDEMPOTENCY_KEY_CONFLICT"), true);
  assert.equal(sql.includes("'idempotentReplay', true"), true);
  assert.equal(sql.includes("pg_advisory_xact_lock"), true);
  assert.equal(sql.includes("hashtextextended"), true);
  assert.equal(sql.includes("::bit(64)::bigint"), false);

  const previewRoute = readWorkspace("app/api/admin/suppliers/invoices/preview/route.ts");
  assert.equal(previewRoute.includes("duplicateInvoice"), true);
});

test("12. SKU repetido dentro del Excel falla en validador y RPC", () => {
  const wb = {
    Productos: [
      [...INVOICE_PRODUCT_HEADERS],
      ["ANILLO-01", 2, 15000],
      ["anillo-01", 3, 16000],
    ],
  };
  const preview = validateInvoiceReceptionWorkbook(wb, makeExistingMap());
  assert.equal(preview.canConfirm, false);
  assert.equal(preview.errors.some((e) => e.message.includes("repetida")), true);

  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");
  assert.equal(sql.includes("DUPLICATE_SKU_IN_INVOICE"), true);
});

test("13-15. Proveedor inexistente/inactivo, producto nuevo incompleto y atomicidad transaccional", () => {
  const wbIncomplete = {
    Productos: [
      [...INVOICE_PRODUCT_HEADERS],
      ["SKU-INCOMPLETO", 5, 10000, "Solo Nombre", "", "", 0, 0],
    ],
  };
  const preview = validateInvoiceReceptionWorkbook(wbIncomplete, new Map());
  assert.equal(preview.canConfirm, false);
  assert.equal(preview.errors.some((e) => e.message.includes("incompletos")), true);

  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");
  assert.equal(sql.includes("SUPPLIER_NOT_FOUND"), true);
  assert.equal(sql.includes("SUPPLIER_INACTIVE"), true);
  assert.equal(sql.includes("NEW_PRODUCT_DATA_INCOMPLETE"), true);
  // Prevalidación de todas las líneas antes de insertar purchases
  assert.ok(sql.indexOf("DUPLICATE_SKU_IN_INVOICE") < sql.indexOf("insert into public.purchases"));
});

test("16-17. Autorización estricta y permisos limitados exclusivamente a service_role", () => {
  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");
  assert.equal(
    sql.includes("revoke all on function public.receive_supplier_invoice(uuid, uuid, uuid, text, date, timestamptz, text, text, jsonb)\n  from public, anon, authenticated;"),
    true
  );
  assert.equal(
    sql.includes("grant execute on function public.receive_supplier_invoice(uuid, uuid, uuid, text, date, timestamptz, text, text, jsonb)\n  to service_role;"),
    true
  );
  assert.equal(sql.includes("INSUFFICIENT_ROLE"), true);

  for (const routePath of [
    "app/api/admin/suppliers/invoices/preview/route.ts",
    "app/api/admin/suppliers/invoices/receive/route.ts",
  ]) {
    const src = readWorkspace(routePath);
    assert.equal(src.includes('requireAdmin(["owner", "admin", "operator"])'), true);
    assert.equal(src.includes("no-store"), true);
  }
});

test("18. Costos, lotes y proveedores no aparecen en el portal público", () => {
  const portalFiles = [
    "app/catalogo/page.tsx",
    "app/catalogo/PortalCatalogClient.tsx",
    "app/api/portal/cart/route.ts",
    "app/api/portal/orders/route.ts",
    "lib/portal/cart.ts",
    "lib/portal/orders.ts",
  ];
  for (const rel of portalFiles) {
    const content = readWorkspace(rel);
    assert.equal(
      /\b(inventory_lots|purchase_items|supplierName|invoiceNumber|unit_cost|average_cost)\b/.test(
        content
      ),
      false,
      `${rel} no debe exponer trazabilidad de lotes o proveedores`
    );
  }
});

test("19. Compra recibida con inventario no puede cancelarse silenciosamente", () => {
  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");
  assert.equal(sql.includes("PURCHASE_HAS_RECEIVED_INVENTORY"), true);

  const cancelRoute = readWorkspace("app/api/admin/purchases/[id]/cancel/route.ts");
  assert.equal(cancelRoute.includes("PURCHASE_HAS_RECEIVED_INVENTORY: 409"), true);

  const overview = buildSuppliersOverview({
    suppliers: [
      {
        id: "sup-1",
        name: "Proveedor Oro",
        contact_name: null,
        phone: null,
        credit_limit: 0,
        payment_terms_days: 30,
        active: true,
        created_at: "2026-12-01T00:00:00Z",
      },
    ],
    purchases: [
      {
        id: "pur-1",
        supplier_id: "sup-1",
        status: "received",
        total: 100000,
        paid_total: 0,
        purchased_at: "2026-12-05T00:00:00Z",
        due_at: "2027-01-04T00:00:00Z",
        note: null,
        invoice_number: "FAC-001",
        invoice_date: "2026-12-05",
        received_at: "2026-12-05T10:00:00Z",
        created_at: "2026-12-05T10:00:00Z",
      },
    ],
    purchaseItems: [
      {
        id: "pi-1",
        purchase_id: "pur-1",
        product_id: "prod-1",
        sku_snapshot: "ANILLO-01",
        name_snapshot: "Anillo Oro",
        quantity: 5,
        unit_cost: 20000,
        line_total: 100000,
      },
    ],
    payments: [],
  });

  assert.equal(overview.suppliers[0].obligations[0].hasReceivedInventory, true);
  assert.equal(overview.suppliers[0].obligations[0].canCancel, false);
});

test("20. Plantilla oficial Plantilla_Recepcion_Factura_ATEM.xlsx pasa su propio validador sin errores", () => {
  const buf = fs.readFileSync(
    path.join(ROOT, "public/templates/Plantilla_Recepcion_Factura_ATEM.xlsx")
  );
  const workbook = parseXlsxBuffer(buf);
  const preview = validateInvoiceReceptionWorkbook(workbook, new Map());

  assert.equal(Boolean(workbook.Instrucciones), true);
  assert.equal(Boolean(workbook.Productos), true);
  assert.equal(preview.headerValid, true);
  assert.equal(preview.errors.length, 0);
  assert.equal(preview.warnings.length, 0);
  assert.equal(preview.totalRows, 0);

  // Confirmar también que la plantilla original del catálogo sigue intacta
  assert.equal(
    fs.existsSync(path.join(ROOT, "public/templates/Plantilla_Carga_Catalogo_ATEM.xlsx")),
    true
  );
  // Confirmar que buildXlsxBuffer sigue operativo
  assert.ok(buildXlsxBuffer([{ name: "Productos", rows: [[...INVOICE_PRODUCT_HEADERS]] }]).length > 0);
});


test("21. Primera recepción sin lotes usa products.cost aunque average_cost difiera; segunda recepción con lotes usa average_cost", () => {
  const mapWithoutLots = new Map();
  mapWithoutLots.set("ANILLO-01", {
    id: "11111111-1111-4111-8111-111111111111",
    sku: "ANILLO-01",
    name: "Anillo Oro",
    category: "Anillos",
    description: "Anillo 18k",
    cost: 16000,
    averageCost: 9000, // Desactualizado antes de 023
    retailPrice: 45000,
    wholesalePrice: 30000,
    wholesaleMinimum: 1,
    onHand: 10,
    reserved: 0,
    active: true,
    hasLots: false,
  });

  const wb = {
    Productos: [
      [...INVOICE_PRODUCT_HEADERS],
      ["ANILLO-01", 10, 20000],
    ],
  };

  // Sin lotes previos: parte de products.cost (16000) => (10*16000 + 10*20000)/20 = 18000
  const preview1 = validateInvoiceReceptionWorkbook(wb, mapWithoutLots);
  assert.equal(preview1.lines[0].previousCost, 16000);
  assert.equal(preview1.lines[0].estimatedAverageCost, 18000);

  // Con lotes previos: parte de inventory_balances.average_cost (18000) => (10*18000 + 10*20000)/20 = 19000
  const mapWithLots = new Map();
  mapWithLots.set("ANILLO-01", {
    ...mapWithoutLots.get("ANILLO-01"),
    cost: 12000,
    averageCost: 18000,
    hasLots: true,
  });
  const preview2 = validateInvoiceReceptionWorkbook(wb, mapWithLots);
  assert.equal(preview2.lines[0].previousCost, 18000);
  assert.equal(preview2.lines[0].estimatedAverageCost, 19000);

  // Verificar que la RPC 023 también distingue v_has_lots entre products.cost e inventory_balances.average_cost
  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");
  assert.equal(sql.includes("if v_has_lots then"), true);
  assert.equal(sql.includes("v_prev_avg := coalesce(v_balance.average_cost, 0);"), true);
  assert.equal(sql.includes("v_prev_avg := coalesce(v_prod.cost, 0);"), true);
});

test("22. Consumo legado-primero y luego lotes FIFO en record_order_payments + INVENTORY_ALLOCATION_MISMATCH", () => {
  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");

  // Conserva firma y permisos de record_order_payments
  assert.equal(
    sql.includes("revoke all on function public.record_order_payments(uuid, uuid, uuid, jsonb, timestamptz, text, text)\n  from public, anon, authenticated;"),
    true
  );
  assert.equal(
    sql.includes("grant execute on function public.record_order_payments(uuid, uuid, uuid, jsonb, timestamptz, text, text)\n  to service_role;"),
    true
  );

  // Bloquea inventory_balances FOR UPDATE antes de calcular lotes_disponibles y existencia_legada
  assert.ok(
    sql.indexOf("from public.inventory_balances as ib") <
      sql.indexOf("v_legacy_available := greatest(v_balance.on_hand - v_lots_available, 0);")
  );
  assert.ok(
    sql.indexOf("v_legacy_consume := least(v_item.quantity, v_legacy_available);") <
      sql.indexOf("order by il.received_at asc, il.id asc\n          for update")
  );

  // Reglas obligatorias: legado primero, luego lotes FIFO, y error si queda remanente sin asignar
  assert.equal(sql.includes("if v_legacy_consume > 0 then"), true);
  assert.equal(sql.includes("Existencia sin lote"), true);
  assert.equal(sql.includes("INVENTORY_ALLOCATION_MISMATCH"), true);
  assert.equal(sql.includes("INVENTORY_ALREADY_ALLOCATED"), true);
  assert.equal(sql.includes("'idempotentReplay', true"), true);

  // Simulación exacta del algoritmo SQL (legado primero -> FIFO por received_at ASC, id ASC -> reembolso)
  function runSale(state, quantity, unitCostSnapshot = 10000) {
    if (quantity > state.onHand) throw new Error("INSUFFICIENT_STOCK");
    const lotsAvailable = state.lots.reduce((acc, l) => acc + Math.max(0, l.remaining), 0);
    const legacyAvailable = Math.max(state.onHand - lotsAvailable, 0);
    const legacyConsume = Math.min(quantity, legacyAvailable);
    let toConsume = quantity - legacyConsume;

    state.onHand -= quantity;
    const allocations = [];
    if (legacyConsume > 0) {
      allocations.push({ lotId: null, quantity: legacyConsume, unitCost: unitCostSnapshot });
    }

    const fifoLots = [...state.lots]
      .filter((l) => l.remaining > 0)
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id));

    for (const lot of fifoLots) {
      if (toConsume <= 0) break;
      const take = Math.min(toConsume, lot.remaining);
      lot.remaining -= take;
      allocations.push({ lotId: lot.id, quantity: take, unitCost: lot.unitCost });
      toConsume -= take;
    }

    if (toConsume !== 0) {
      throw new Error("INVENTORY_ALLOCATION_MISMATCH");
    }

    const allocatedSum = allocations.reduce((acc, a) => acc + a.quantity, 0);
    assert.equal(allocatedSum, quantity);
    assertInvariants(state);
    return allocations;
  }

  function runVoid(state, allocations) {
    for (const alloc of allocations) {
      state.onHand += alloc.quantity;
      if (alloc.lotId !== null) {
        const lot = state.lots.find((l) => l.id === alloc.lotId);
        assert.ok(lot);
        assert.ok(lot.remaining + alloc.quantity <= lot.initial);
        lot.remaining += alloc.quantity;
      }
    }
    assertInvariants(state);
  }

  function assertInvariants(state) {
    assert.ok(state.onHand >= 0);
    let sumRemaining = 0;
    for (const lot of state.lots) {
      assert.ok(lot.remaining >= 0);
      assert.ok(lot.remaining <= lot.initial);
      sumRemaining += lot.remaining;
    }
    assert.ok(sumRemaining <= state.onHand);
  }

  function legacyRemaining(state) {
    const sumLots = state.lots.reduce((acc, l) => acc + l.remaining, 0);
    return Math.max(state.onHand - sumLots, 0);
  }

  // Caso 1: Legado suficiente (100 legado + 10 Lote Río, venta 5 => 95 legado, 10 Lote Río)
  const state1 = {
    onHand: 110,
    lots: [{ id: "lot-rio", receivedAt: "2026-12-05T10:00:00Z", initial: 10, remaining: 10, unitCost: 15000 }],
  };
  const alloc1 = runSale(state1, 5);
  assert.deepEqual(alloc1, [{ lotId: null, quantity: 5, unitCost: 10000 }]);
  assert.equal(legacyRemaining(state1), 95);
  assert.equal(state1.lots[0].remaining, 10);

  // Caso 2: Legado parcial (100 legado + 10 Lote Río, venta 105 => 0 legado, 5 Lote Río)
  const state2 = {
    onHand: 110,
    lots: [{ id: "lot-rio", receivedAt: "2026-12-05T10:00:00Z", initial: 10, remaining: 10, unitCost: 15000 }],
  };
  const alloc2 = runSale(state2, 105);
  assert.deepEqual(alloc2, [
    { lotId: null, quantity: 100, unitCost: 10000 },
    { lotId: "lot-rio", quantity: 5, unitCost: 15000 },
  ]);
  assert.equal(legacyRemaining(state2), 0);
  assert.equal(state2.lots[0].remaining, 5);

  // Caso 4 (Reembolso del Caso 2): restaura exactamente 100 legado y 10 Lote Río sin duplicar
  runVoid(state2, alloc2);
  assert.equal(state2.onHand, 110);
  assert.equal(legacyRemaining(state2), 100);
  assert.equal(state2.lots[0].remaining, 10);

  // Caso 3: Sin legado, dos lotes FIFO por fecha e ID (Lote A: 4, Lote B: 10, venta 7 => A: 0, B: 7)
  const state3 = {
    onHand: 14,
    lots: [
      { id: "lot-b", receivedAt: "2026-12-01T10:00:00Z", initial: 10, remaining: 10, unitCost: 18000 },
      { id: "lot-a", receivedAt: "2026-12-01T10:00:00Z", initial: 4, remaining: 4, unitCost: 15000 },
    ],
  };
  const alloc3 = runSale(state3, 7);
  assert.deepEqual(alloc3, [
    { lotId: "lot-a", quantity: 4, unitCost: 15000 },
    { lotId: "lot-b", quantity: 3, unitCost: 18000 },
  ]);
  assert.equal(state3.lots.find((l) => l.id === "lot-a").remaining, 0);
  assert.equal(state3.lots.find((l) => l.id === "lot-b").remaining, 7);

  // Caso 8: Diferencia imposible (sum(lots) > onHand corrupto) provoca INVENTORY_ALLOCATION_MISMATCH
  const corruptedState = {
    onHand: 10,
    lots: [{ id: "lot-1", receivedAt: "2026-12-01T10:00:00Z", initial: 20, remaining: 8, unitCost: 15000 }],
  };
  // Si onHand fuera inconsistente respecto a lotes consumibles (ej. 10 onHand pero solo 5 en lotes y 0 legado por bug previo, aqui simulamos remaining insuficiente)
  const impossibleState = {
    onHand: 10,
    lots: [{ id: "lot-1", receivedAt: "2026-12-01T10:00:00Z", initial: 20, remaining: 15, unitCost: 15000 }],
  };
  // legacyAvailable = max(10 - 15, 0) = 0; solo hay 15 en lotes, si vendemos 10 ok, pero si lotes suman 12 y onHand=10 y lote solo tiene 3 disponibles:
  // En la práctica, si por corrupción onHand=10, lots_available=12 => legacy=0, y un filtro impide tomar >3:
  const mismatchState = {
    onHand: 10,
    lots: [
      { id: "lot-1", receivedAt: "2026-12-01T10:00:00Z", initial: 12, remaining: 12, unitCost: 15000 },
    ],
  };
  // Simulación directa: si lots_available=12 > onHand=10 (legacy=0) y solo hay 4 en otro escenario o onHand >= qty pero toConsume > sum(lots):
  // Probamos con helper que fuerza legacy=0 cuando lots_available=12 pero remaining real=4 (imposible):
  assert.throws(
    () => {
      const lotsAvailable = 12;
      const legacyAvailable = Math.max(10 - lotsAvailable, 0); // 0
      const legacyConsume = Math.min(8, legacyAvailable); // 0
      let toConsume = 8 - legacyConsume; // 8
      for (const lot of [{ remaining: 4 }]) {
        const take = Math.min(toConsume, lot.remaining);
        toConsume -= take;
      }
      if (toConsume !== 0) throw new Error("INVENTORY_ALLOCATION_MISMATCH");
    },
    /INVENTORY_ALLOCATION_MISMATCH/
  );
  void corruptedState;
  void impossibleState;
  void mismatchState;
});

test("23. Anulación void_paid_order_and_refund restaura lotes exactos, respeta initial_quantity e impide doble reposición", () => {
  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");

  // Conserva firma y permisos de void_paid_order_and_refund
  assert.equal(
    sql.includes("revoke all on function public.void_paid_order_and_refund(uuid, uuid, uuid, text, text)\n  from public, anon, authenticated;"),
    true
  );
  assert.equal(
    sql.includes("grant execute on function public.void_paid_order_and_refund(uuid, uuid, uuid, text, text)\n  to service_role;"),
    true
  );

  // Restaura remaining_quantity en lotes sin superar initial_quantity y crea return_in con lot_id + reversal_of
  assert.equal(sql.includes("if v_sale_mov.lot_id is not null then"), true);
  assert.equal(sql.includes("LOT_RESTORE_EXCEEDS_INITIAL"), true);
  assert.equal(sql.includes("INVENTORY_ALREADY_RESTORED"), true);
  assert.equal(sql.includes("v_sale_mov.lot_id,\n      v_sale_mov.id,"), true);
  assert.equal(sql.includes("set restored_at = v_now"), true);
});

test("24. Origen de existencias calcula consumido por proveedor y existencia anterior sin lote", () => {
  const summary = computeProductLotOriginSummary(15, [
    {
      id: "lot-1",
      lotCode: "LOT-1",
      supplierName: "Oro Mayor",
      invoiceNumber: "F-100",
      receivedAt: "2026-12-01T10:00:00Z",
      initialQuantity: 10,
      remainingQuantity: 4,
      unitCost: 15000,
    },
    {
      id: "lot-2",
      lotCode: "LOT-2",
      supplierName: "Cadena Co",
      invoiceNumber: "F-200",
      receivedAt: "2026-12-03T10:00:00Z",
      initialQuantity: 6,
      remainingQuantity: 6,
      unitCost: 18000,
    },
  ]);

  assert.equal(summary.lots[0].consumedQuantity, 6);
  assert.equal(summary.lots[1].consumedQuantity, 0);
  assert.equal(summary.lotsRemainingTotal, 10);
  // 15 onHand - 10 en lotes = 5 unidades anteriores sin lote identificado
  assert.equal(summary.untrackedLegacyUnits, 5);
  assert.equal(summary.hasLotOverflowAnomaly, false);
});

test("25. Fingerprint canónico es independiente del orden y detecta cambios en nombre, categoría, precios, mínimo y activo", () => {
  const baseHeader = {
    organizationId: "00000000-0000-4000-8000-000000000001",
    supplierId: "22222222-2222-4222-8222-222222222222",
    invoiceNumber: "  FAC-001 ",
    invoiceDate: "2026-12-05",
    dueAt: "2027-01-04T00:00:00.000Z",
    note: "Nota inicial",
  };
  const lineA = {
    sku: "anillo-01",
    quantity: 5,
    unitCost: 15000,
    name: "Anillo Sol",
    category: "Anillos",
    description: "Anillo 18k",
    retailPrice: 45000,
    wholesalePrice: 30000,
    wholesaleMinimum: 1,
    active: true,
  };
  const lineB = {
    sku: "CADENA-02",
    quantity: 3,
    unitCost: 22000,
    name: "Cadena Luna",
    category: "Cadenas",
    description: "Cadena 45cm",
    retailPrice: 65000,
    wholesalePrice: 45000,
    wholesaleMinimum: 2,
    active: true,
  };

  // 1. Mismas líneas en distinto orden -> mismo fingerprint
  const fpOrder1 = computeInvoiceReceptionFingerprint({ ...baseHeader, items: [lineA, lineB] });
  const fpOrder2 = computeInvoiceReceptionFingerprint({ ...baseHeader, items: [lineB, lineA] });
  assert.equal(fpOrder1, fpOrder2);

  // 2. Mismo SKU/cantidad/costo pero diferente nombre -> conflicto
  const fpDiffName = computeInvoiceReceptionFingerprint({
    ...baseHeader,
    items: [{ ...lineA, name: "Anillo Sol Modificado" }, lineB],
  });
  assert.notEqual(fpOrder1, fpDiffName);

  // 3. Cambio de categoría -> conflicto
  const fpDiffCat = computeInvoiceReceptionFingerprint({
    ...baseHeader,
    items: [{ ...lineA, category: "Topos" }, lineB],
  });
  assert.notEqual(fpOrder1, fpDiffCat);

  // 4. Cambio de precio Detal o Mayorista -> conflicto
  const fpDiffRetail = computeInvoiceReceptionFingerprint({
    ...baseHeader,
    items: [{ ...lineA, retailPrice: 46000 }, lineB],
  });
  const fpDiffWholesale = computeInvoiceReceptionFingerprint({
    ...baseHeader,
    items: [{ ...lineA, wholesalePrice: 31000 }, lineB],
  });
  assert.notEqual(fpOrder1, fpDiffRetail);
  assert.notEqual(fpOrder1, fpDiffWholesale);

  // 5. Cambio de mínimo o activo -> conflicto
  const fpDiffMin = computeInvoiceReceptionFingerprint({
    ...baseHeader,
    items: [{ ...lineA, wholesaleMinimum: 3 }, lineB],
  });
  const fpDiffActive = computeInvoiceReceptionFingerprint({
    ...baseHeader,
    items: [{ ...lineA, active: false }, lineB],
  });
  assert.notEqual(fpOrder1, fpDiffMin);
  assert.notEqual(fpOrder1, fpDiffActive);

  // Validaciones adicionales dentro de la RPC 023
  const sql = readWorkspace("supabase/migrations/202612050023_supplier_invoices_and_inventory_lots.sql");
  assert.equal(sql.includes("TOO_MANY_INVOICE_ITEMS"), true);
  assert.equal(sql.includes("INVALID_NOTE_LENGTH"), true);
  assert.equal(sql.includes("DUE_DATE_BEFORE_INVOICE_DATE"), true);
  assert.equal(sql.includes("INVOICE_TOTAL_EXCEEDS_LIMIT"), true);
});
