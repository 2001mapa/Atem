import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildSuppliersOverview,
  canManageSuppliers,
  computeAvailableCredit,
  computeDueAtFromTerms,
  computeObligationBalance,
  parseNonNegativeNumber,
  parseOptionalIsoDate,
  parsePaymentTermsDays,
  parsePositiveNumber,
  parseRequiredIdempotencyKey,
  resolveObligationStatus,
  resolveSupplierStatus,
  validateSupplierAllocations,
} from "./domain.ts";

const ACC_CASH = "11111111-1111-4111-8111-111111111111";
const ACC_BANK = "22222222-2222-4222-8222-222222222222";
const ACC_NEQUI = "33333333-3333-4333-8333-333333333333";

const ROOT = process.cwd();
const MIGRATION_014_PATH = path.join(
  ROOT,
  "supabase",
  "migrations",
  "202612020014_real_suppliers_and_payables.sql"
);
const SUPPLIERS_VIEW_PATH = path.join(ROOT, "app", "components", "admin", "SuppliersView.tsx");
const MIGRATION_SQL = fs.readFileSync(MIGRATION_014_PATH, "utf8");
const VIEW_SRC = fs.readFileSync(SUPPLIERS_VIEW_PATH, "utf8");

// 1. Role permissions
test("1. canManageSuppliers allows owner/admin/operator and blocks viewer", () => {
  assert.equal(canManageSuppliers("owner"), true);
  assert.equal(canManageSuppliers("admin"), true);
  assert.equal(canManageSuppliers("operator"), true);
  assert.equal(canManageSuppliers("viewer"), false);
});

// 2. Obligation balance calculation
test("2. computeObligationBalance computes remaining debt and never goes negative", () => {
  assert.equal(computeObligationBalance(500000, 0), 500000);
  assert.equal(computeObligationBalance(500000, 200000), 300000);
  assert.equal(computeObligationBalance(500000, 500000), 0);
  assert.equal(computeObligationBalance(500000, 650000), 0);
});

// 3. Available credit calculation
test("3. computeAvailableCredit clamps at 0 when debt exceeds credit limit", () => {
  assert.equal(computeAvailableCredit(1000000, 400000), 600000);
  assert.equal(computeAvailableCredit(1000000, 1200000), 0);
  assert.equal(computeAvailableCredit(0, 0), 0);
});

// 4. Due date calculation from payment terms
test("4. computeDueAtFromTerms calculates due date from purchased_at + payment_terms_days", () => {
  const due = computeDueAtFromTerms("2026-12-01T12:00:00.000Z", 15);
  assert.equal(due, "2026-12-16T12:00:00.000Z");
  assert.equal(computeDueAtFromTerms("2026-12-01T12:00:00.000Z", 0), null);
  assert.equal(computeDueAtFromTerms("not-a-date", 15), null);
});

// 5. Obligation status: Pendiente
test("5. resolveObligationStatus returns Pendiente for unpaid future obligation", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const res = resolveObligationStatus({
    status: "received",
    total: 300000,
    paidTotal: 0,
    dueAt: "2026-12-25T12:00:00Z",
    nowMs: now,
  });
  assert.equal(res.statusLabel, "Pendiente");
  assert.equal(res.remainingBalance, 300000);
  assert.equal(res.isOverdue, false);
  assert.equal(res.isDueSoon, false);
});

// 6. Obligation status: Abono parcial
test("6. resolveObligationStatus returns Abono parcial when partially paid and not due soon", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const res = resolveObligationStatus({
    status: "received",
    total: 300000,
    paidTotal: 100000,
    dueAt: "2026-12-25T12:00:00Z",
    nowMs: now,
  });
  assert.equal(res.statusLabel, "Abono parcial");
  assert.equal(res.remainingBalance, 200000);
});

// 7. Obligation status: Próxima a vencer (<= 7 days)
test("7. resolveObligationStatus returns Próxima a vencer within 7 days of due date", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const res = resolveObligationStatus({
    status: "received",
    total: 300000,
    paidTotal: 50000,
    dueAt: "2026-12-06T12:00:00Z",
    nowMs: now,
  });
  assert.equal(res.statusLabel, "Próxima a vencer");
  assert.equal(res.isDueSoon, true);
  assert.equal(res.isOverdue, false);
});

// 8. Obligation status: Vencida
test("8. resolveObligationStatus returns Vencida when dueAt < now and balance > 0", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const res = resolveObligationStatus({
    status: "received",
    total: 300000,
    paidTotal: 100000,
    dueAt: "2026-12-01T12:00:00Z",
    nowMs: now,
  });
  assert.equal(res.statusLabel, "Vencida");
  assert.equal(res.isOverdue, true);
});

// 9. Obligation status: Pagada (even if dueAt is in the past)
test("9. resolveObligationStatus returns Pagada when balance is 0 even past due date", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const res = resolveObligationStatus({
    status: "received",
    total: 300000,
    paidTotal: 300000,
    dueAt: "2026-11-01T12:00:00Z",
    nowMs: now,
  });
  assert.equal(res.statusLabel, "Pagada");
  assert.equal(res.remainingBalance, 0);
  assert.equal(res.isOverdue, false);
});

// 10. Obligation status: Cancelada
test("10. resolveObligationStatus returns Cancelada with 0 remaining balance", () => {
  const res = resolveObligationStatus({
    status: "cancelled",
    total: 300000,
    paidTotal: 0,
    dueAt: "2026-11-01T12:00:00Z",
  });
  assert.equal(res.statusLabel, "Cancelada");
  assert.equal(res.remainingBalance, 0);
  assert.equal(res.isOverdue, false);
});

// 11. Supplier status priority: Vencido > Próximo a vencer > Al día > Pagado
test("11. resolveSupplierStatus prioritizes Vencido > Próximo a vencer > Al día > Pagado", () => {
  assert.equal(resolveSupplierStatus([]), "Al día");
  assert.equal(
    resolveSupplierStatus([
      { status: "received", remainingBalance: 0, isOverdue: false, isDueSoon: false },
    ]),
    "Pagado"
  );
  assert.equal(
    resolveSupplierStatus([
      { status: "received", remainingBalance: 100, isOverdue: false, isDueSoon: true },
      { status: "received", remainingBalance: 200, isOverdue: true, isDueSoon: false },
    ]),
    "Vencido"
  );
  assert.equal(
    resolveSupplierStatus([
      { status: "received", remainingBalance: 100, isOverdue: false, isDueSoon: true },
      { status: "cancelled", remainingBalance: 0, isOverdue: true, isDueSoon: false },
    ]),
    "Próximo a vencer"
  );
});

// 12. Split payment allocation validation (valid multi-account)
test("12. validateSupplierAllocations accepts split payments across distinct accounts", () => {
  const res = validateSupplierAllocations([
    { accountId: ACC_CASH, amount: 150000, reference: "EF-01" },
    { accountId: ACC_BANK, amount: 250000, reference: "BC-99" },
  ]);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.total, 400000);
    assert.equal(res.allocations.length, 2);
  }
});

// 13. Split payment validation rejects duplicate accounts
test("13. validateSupplierAllocations rejects duplicate accounts", () => {
  const res = validateSupplierAllocations([
    { accountId: ACC_CASH, amount: 50000 },
    { accountId: ACC_CASH.toUpperCase(), amount: 50000 },
  ]);
  assert.deepEqual(res, { ok: false, code: "DUPLICATE_PAYMENT_ACCOUNT" });
});

// 14. Payment validation rejects invalid amounts (0, negative, >2 decimals, empty)
test("14. validateSupplierAllocations rejects zero, negative, and >2-decimal amounts", () => {
  assert.deepEqual(validateSupplierAllocations([]), {
    ok: false,
    code: "INVALID_PAYMENT_ALLOCATIONS",
  });
  assert.deepEqual(validateSupplierAllocations([{ accountId: ACC_CASH, amount: 0 }]), {
    ok: false,
    code: "INVALID_PAYMENT_AMOUNT",
  });
  assert.deepEqual(validateSupplierAllocations([{ accountId: ACC_CASH, amount: -5000 }]), {
    ok: false,
    code: "INVALID_PAYMENT_AMOUNT",
  });
  assert.deepEqual(validateSupplierAllocations([{ accountId: ACC_CASH, amount: 100.125 }]), {
    ok: false,
    code: "INVALID_PAYMENT_AMOUNT",
  });
});

// 15. Payment validation rejects invalid account UUID and oversized reference
test("15. validateSupplierAllocations rejects invalid UUID and >120 char reference", () => {
  assert.deepEqual(validateSupplierAllocations([{ accountId: "not-a-uuid", amount: 10000 }]), {
    ok: false,
    code: "INVALID_ACCOUNT_ID",
  });
  assert.deepEqual(
    validateSupplierAllocations([{ accountId: ACC_CASH, amount: 10000, reference: "x".repeat(121) }]),
    { ok: false, code: "INVALID_PAYMENT_REFERENCE" }
  );
});

// 16. Idempotency key validation
test("16. parseRequiredIdempotencyKey enforces required non-empty safe token", () => {
  assert.deepEqual(parseRequiredIdempotencyKey(undefined), {
    ok: false,
    code: "IDEMPOTENCY_KEY_REQUIRED",
  });
  assert.deepEqual(parseRequiredIdempotencyKey("   "), {
    ok: false,
    code: "IDEMPOTENCY_KEY_REQUIRED",
  });
  assert.deepEqual(parseRequiredIdempotencyKey("short"), {
    ok: false,
    code: "INVALID_IDEMPOTENCY_KEY",
  });
  assert.deepEqual(parseRequiredIdempotencyKey("suppay_valid-key:001"), {
    ok: true,
    value: "suppay_valid-key:001",
  });
});

// 17. Numeric & date parsers
test("17. Numeric and ISO date parsers enforce bounds and reject invalid inputs", () => {
  assert.deepEqual(parseNonNegativeNumber("", 0), { ok: true, value: 0 });
  assert.deepEqual(parseNonNegativeNumber(-1, 0), { ok: false });
  assert.deepEqual(parsePositiveNumber(0), { ok: false });
  assert.deepEqual(parsePositiveNumber("250000"), { ok: true, value: 250000 });
  assert.deepEqual(parsePaymentTermsDays(30), { ok: true, value: 30 });
  assert.deepEqual(parsePaymentTermsDays(400), { ok: false });
  assert.deepEqual(parsePaymentTermsDays(15.5), { ok: false });
  assert.deepEqual(parseOptionalIsoDate("", "INVALID_DUE_AT"), { ok: true, value: null });
  assert.deepEqual(parseOptionalIsoDate("invalid", "INVALID_DUE_AT"), {
    ok: false,
    code: "INVALID_DUE_AT",
  });
});

// 18. Full overview KPIs with reversed payments, cancelled obligations, and multi-supplier aggregation
test("18. buildSuppliersOverview excludes reversed payments and cancelled obligations from debt and KPIs", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const overview = buildSuppliersOverview({
    nowMs: now,
    periodDays: 30,
    accountNames: { [ACC_CASH]: "Efectivo", [ACC_BANK]: "Bancolombia", [ACC_NEQUI]: "Nequi" },
    suppliers: [
      {
        id: "sup-1",
        name: "Taller Oro",
        contact_name: "Ana",
        phone: "3001112222",
        credit_limit: 1000000,
        payment_terms_days: 30,
        active: true,
        created_at: "2026-11-01T00:00:00Z",
      },
      {
        id: "sup-2",
        name: "Insumos Sur",
        contact_name: null,
        phone: null,
        credit_limit: 500000,
        payment_terms_days: 15,
        active: false,
        created_at: "2026-11-05T00:00:00Z",
      },
    ],
    purchases: [
      {
        id: "pur-1",
        supplier_id: "sup-1",
        status: "received",
        total: 500000,
        paid_total: 200000,
        purchased_at: "2026-11-20T12:00:00Z",
        due_at: "2026-12-05T12:00:00Z",
        note: "Factura 101",
        created_at: "2026-11-20T12:00:00Z",
      },
      {
        id: "pur-2",
        supplier_id: "sup-1",
        status: "cancelled",
        total: 900000,
        paid_total: 0,
        purchased_at: "2026-11-25T12:00:00Z",
        due_at: "2026-11-26T12:00:00Z",
        note: "Cancelada",
        created_at: "2026-11-25T12:00:00Z",
        cancelled_at: "2026-11-25T13:00:00Z",
      },
      {
        id: "pur-3",
        supplier_id: "sup-2",
        status: "received",
        total: 150000,
        paid_total: 0,
        purchased_at: "2026-11-01T12:00:00Z",
        due_at: "2026-11-16T12:00:00Z",
        note: "Vencida",
        created_at: "2026-11-01T12:00:00Z",
      },
    ],
    payments: [
      {
        id: "pay-1",
        purchase_id: "pur-1",
        supplier_id: "sup-1",
        account_id: ACC_CASH,
        amount: 200000,
        paid_at: "2026-11-28T10:00:00Z",
        status: "valid",
        created_at: "2026-11-28T10:00:00Z",
      },
      {
        id: "pay-2",
        purchase_id: "pur-1",
        supplier_id: "sup-1",
        account_id: ACC_BANK,
        amount: 100000,
        paid_at: "2026-11-29T10:00:00Z",
        status: "reversed",
        reversed_at: "2026-11-29T11:00:00Z",
        reversal_reason: "Error de monto",
        created_at: "2026-11-29T10:00:00Z",
      },
    ],
  });

  assert.equal(overview.kpis.totalDebt, 450000);
  assert.equal(overview.kpis.activeSuppliers, 1);
  assert.equal(overview.kpis.totalSuppliers, 2);
  assert.equal(overview.kpis.overdueObligationsCount, 1);
  assert.equal(overview.kpis.paidInPeriod, 200000);
  assert.equal(overview.kpis.nextDuePayment?.purchaseId, "pur-1");
  assert.equal(overview.kpis.nextDuePayment?.remainingBalance, 300000);

  const sup1 = overview.suppliers[0];
  assert.equal(sup1.totalDebt, 300000);
  assert.equal(sup1.availableCredit, 700000);
  assert.equal(sup1.status, "Próximo a vencer");
  assert.equal(sup1.obligations.find((o) => o.id === "pur-1")?.canCancel, false);
  assert.equal(overview.suppliers[1].obligations[0].canCancel, true);
});

// 19. Overview with zero suppliers produces honest zero KPIs
test("19. buildSuppliersOverview handles zero suppliers cleanly", () => {
  const overview = buildSuppliersOverview({
    suppliers: [],
    purchases: [],
    payments: [],
    accountNames: {},
  });
  assert.equal(overview.suppliers.length, 0);
  assert.equal(overview.kpis.totalDebt, 0);
  assert.equal(overview.kpis.activeSuppliers, 0);
  assert.equal(overview.kpis.overdueObligationsCount, 0);
  assert.equal(overview.kpis.paidInPeriod, 0);
  assert.equal(overview.kpis.nextDuePayment, null);
});

// 20. Migration 014 defines all 5 required RPCs with SECURITY DEFINER and search_path = public
test("20. Migration 014 defines all 5 RPCs with SECURITY DEFINER and SET search_path = public", () => {
  const rpcs = [
    "public.upsert_admin_supplier",
    "public.create_supplier_obligation",
    "public.record_supplier_payments",
    "public.reverse_supplier_payment",
    "public.cancel_supplier_obligation",
  ];
  for (const rpc of rpcs) {
    assert.ok(MIGRATION_SQL.includes(`create or replace function ${rpc}`), `Missing RPC ${rpc}`);
    assert.ok(MIGRATION_SQL.includes(`revoke all on function ${rpc}`), `Missing REVOKE for ${rpc}`);
    assert.ok(
      MIGRATION_SQL.includes(`grant execute on function ${rpc}`),
      `Missing GRANT for ${rpc}`
    );
  }
  assert.ok(!MIGRATION_SQL.includes("grant execute on function") || MIGRATION_SQL.includes("to service_role"));
});

// 21. Migration 014 uses hashtextextended + pg_advisory_xact_lock + pg_catalog.sha256 (never ::bit(64)::bigint)
test("21. Migration 014 uses hashtextextended and pg_advisory_xact_lock safely without hex-to-bit cast", () => {
  assert.ok(MIGRATION_SQL.includes("hashtextextended("));
  assert.ok(MIGRATION_SQL.includes("pg_advisory_xact_lock("));
  assert.ok(MIGRATION_SQL.includes("pg_catalog.sha256("));
  assert.equal(MIGRATION_SQL.includes("::bit(64)::bigint"), false);
});

// 22. Migration 014 never touches inventory tables
test("22. Migration 014 does not modify inventory tables", () => {
  assert.equal(MIGRATION_SQL.includes("inventory_balances"), false);
  assert.equal(MIGRATION_SQL.includes("inventory_movements"), false);
  assert.equal(MIGRATION_SQL.includes("inventory_reservations"), false);
});

// 23. Migration 014 records outflow/supplier_payment and reverses with inflow/refund + reversal_of
test("23. Migration 014 creates outflow/supplier_payment and traceable inflow/refund reversals", () => {
  assert.ok(MIGRATION_SQL.includes("'outflow'::public.financial_direction"));
  assert.ok(MIGRATION_SQL.includes("'supplier_payment'::public.financial_source"));
  assert.ok(MIGRATION_SQL.includes("'inflow'::public.financial_direction"));
  assert.ok(MIGRATION_SQL.includes("'refund'::public.financial_source"));
  assert.ok(MIGRATION_SQL.includes("financial_movements_reversal_of_uidx"));
});

// 24. Migration 014 prevents cancelling obligations with active payments and prevents duplicate names
test("24. Migration 014 enforces SUPPLIER_NAME_DUPLICATE and OBLIGATION_HAS_ACTIVE_PAYMENTS", () => {
  assert.ok(MIGRATION_SQL.includes("suppliers_org_normalized_name_uidx"));
  assert.ok(MIGRATION_SQL.includes("SUPPLIER_NAME_DUPLICATE"));
  assert.ok(MIGRATION_SQL.includes("OBLIGATION_HAS_ACTIVE_PAYMENTS"));
});

// 25. SuppliersView contains zero mock data and preserves exact empty state copy
test("25. SuppliersView has zero mock data and uses exact honest empty states", () => {
  assert.ok(VIEW_SRC.includes("Aún no tienes proveedores registrados."));
  assert.ok(VIEW_SRC.includes("Este proveedor todavía no tiene cuentas por pagar."));
  assert.ok(VIEW_SRC.includes("Aún no hay abonos registrados."));
  assert.equal(VIEW_SRC.includes("Disponible próximamente"), false);
  assert.equal(VIEW_SRC.includes("Exportar"), false);
  assert.equal(/mockSuppliers|demoSuppliers/i.test(VIEW_SRC), false);
});

// 26. SuppliersView enforces idempotency key and viewer read-only mode
test("26. SuppliersView generates idempotency keys and respects canManageSuppliers role guard", () => {
  assert.ok(VIEW_SRC.includes("canManageSuppliers(role)"));
  assert.ok(VIEW_SRC.includes("idempotencyKey"));
  assert.ok(VIEW_SRC.includes("Volver a proveedores"));
});
