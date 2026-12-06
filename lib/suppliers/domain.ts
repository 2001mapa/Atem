export type SupplierRole = "owner" | "admin" | "operator" | "viewer";

export type SupplierStatus = "Al día" | "Próximo a vencer" | "Vencido" | "Pagado";

export type ObligationStatusLabel =
  | "Pendiente"
  | "Abono parcial"
  | "Próxima a vencer"
  | "Vencida"
  | "Pagada"
  | "Cancelada";

export interface SupplierAllocationInput {
  accountId: string;
  amount: number;
  reference: string | null;
}

export interface RawSupplierRow {
  id: string;
  organization_id?: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  credit_limit: number | string;
  payment_terms_days: number | string;
  active: boolean;
  created_at: string;
  updated_at?: string | null;
}

export interface RawPurchaseRow {
  id: string;
  supplier_id: string;
  status: string;
  total: number | string;
  paid_total: number | string;
  purchased_at: string;
  due_at: string | null;
  note: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  received_at?: string | null;
  created_at: string;
  updated_at?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
}

export interface RawPurchaseItemRow {
  id: string;
  purchase_id: string;
  product_id: string;
  sku_snapshot: string;
  name_snapshot: string;
  quantity: number | string;
  unit_cost: number | string;
  line_total: number | string;
}

export interface PurchaseLineItemSummary {
  id: string;
  purchaseId: string;
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitCost: number;
  lineTotal: number;
}

export interface RawSupplierPaymentRow {
  id: string;
  purchase_id: string;
  supplier_id: string;
  account_id: string;
  amount: number | string;
  paid_at: string;
  reference?: string | null;
  note?: string | null;
  status?: string | null;
  reversed_at?: string | null;
  reversal_reason?: string | null;
  created_at: string;
}

export interface SupplierPaymentItem {
  id: string;
  purchaseId: string;
  supplierId: string;
  accountId: string;
  accountName: string;
  amount: number;
  paidAt: string;
  reference: string | null;
  note: string | null;
  reversed: boolean;
  reversedAt: string | null;
  reversalReason: string | null;
  createdAt: string;
}

export interface SupplierObligationItem {
  id: string;
  supplierId: string;
  status: string;
  statusLabel: ObligationStatusLabel;
  total: number;
  paidTotal: number;
  remainingBalance: number;
  purchasedAt: string;
  dueAt: string | null;
  note: string | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  isOverdue: boolean;
  isDueSoon: boolean;
  canPay: boolean;
  canCancel: boolean;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  receivedAt: string | null;
  hasReceivedInventory: boolean;
  itemsCount: number;
  totalUnitsReceived: number;
  items: PurchaseLineItemSummary[];
  payments: SupplierPaymentItem[];
}

export interface SupplierSummaryItem {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  creditLimit: number;
  paymentTermsDays: number;
  active: boolean;
  createdAt: string;
  updatedAt: string | null;
  status: SupplierStatus;
  totalDebt: number;
  totalPaid: number;
  availableCredit: number;
  obligationsCount: number;
  openObligationsCount: number;
  overdueObligationsCount: number;
  nextDueAt: string | null;
  nextDueAmount: number;
  obligations: SupplierObligationItem[];
}

export interface NextDuePaymentSummary {
  purchaseId: string;
  supplierId: string;
  supplierName: string;
  dueAt: string;
  remainingBalance: number;
  isOverdue: boolean;
}

export interface SuppliersKpiSummary {
  totalDebt: number;
  activeSuppliers: number;
  totalSuppliers: number;
  overdueObligationsCount: number;
  paidInPeriod: number;
  periodDays: number;
  nextDuePayment: NextDuePaymentSummary | null;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;
const DUE_SOON_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function canManageSuppliers(role: SupplierRole): boolean {
  return role === "owner" || role === "admin" || role === "operator";
}

export function roundCurrency(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function computeObligationBalance(total: number, validPaidTotal: number): number {
  const safeTotal = Number.isFinite(total) ? Math.max(0, total) : 0;
  const safePaid = Number.isFinite(validPaidTotal) ? Math.max(0, validPaidTotal) : 0;
  return Math.max(0, roundCurrency(safeTotal - safePaid));
}

export function computeAvailableCredit(creditLimit: number, totalDebt: number): number {
  const safeLimit = Number.isFinite(creditLimit) ? Math.max(0, creditLimit) : 0;
  const safeDebt = Number.isFinite(totalDebt) ? Math.max(0, totalDebt) : 0;
  return Math.max(0, roundCurrency(safeLimit - safeDebt));
}

export function computeDueAtFromTerms(
  purchasedAtIso: string,
  paymentTermsDays: number
): string | null {
  if (!Number.isFinite(paymentTermsDays) || paymentTermsDays <= 0) return null;
  const baseMs = Date.parse(purchasedAtIso);
  if (!Number.isFinite(baseMs)) return null;
  const days = Math.floor(paymentTermsDays);
  return new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
}

export function resolveObligationStatus(input: {
  status: string;
  total: number;
  paidTotal: number;
  dueAt: string | null;
  nowMs?: number;
}): {
  statusLabel: ObligationStatusLabel;
  remainingBalance: number;
  isOverdue: boolean;
  isDueSoon: boolean;
} {
  const nowMs = input.nowMs ?? Date.now();
  const remainingBalance = computeObligationBalance(input.total, input.paidTotal);

  if (input.status === "cancelled") {
    return {
      statusLabel: "Cancelada",
      remainingBalance: 0,
      isOverdue: false,
      isDueSoon: false,
    };
  }

  if (remainingBalance <= 0) {
    return {
      statusLabel: "Pagada",
      remainingBalance: 0,
      isOverdue: false,
      isDueSoon: false,
    };
  }

  const dueMs = input.dueAt ? Date.parse(input.dueAt) : Number.NaN;
  const isOverdue = Number.isFinite(dueMs) && dueMs < nowMs;
  const isDueSoon = Number.isFinite(dueMs) && !isOverdue && dueMs <= nowMs + DUE_SOON_WINDOW_MS;

  if (isOverdue) {
    return { statusLabel: "Vencida", remainingBalance, isOverdue: true, isDueSoon: false };
  }
  if (isDueSoon) {
    return { statusLabel: "Próxima a vencer", remainingBalance, isOverdue: false, isDueSoon: true };
  }
  if (input.paidTotal > 0) {
    return { statusLabel: "Abono parcial", remainingBalance, isOverdue: false, isDueSoon: false };
  }
  return { statusLabel: "Pendiente", remainingBalance, isOverdue: false, isDueSoon: false };
}

export function resolveSupplierStatus(
  obligations: Array<{
    status: string;
    remainingBalance: number;
    isOverdue: boolean;
    isDueSoon: boolean;
  }>
): SupplierStatus {
  const validObligations = obligations.filter((item) => item.status === "received");
  if (validObligations.length === 0) return "Al día";

  const openObligations = validObligations.filter((item) => item.remainingBalance > 0);
  if (openObligations.length === 0) return "Pagado";
  if (openObligations.some((item) => item.isOverdue)) return "Vencido";
  if (openObligations.some((item) => item.isDueSoon)) return "Próximo a vencer";
  return "Al día";
}

export function buildSuppliersOverview(input: {
  suppliers: RawSupplierRow[];
  purchases: RawPurchaseRow[];
  purchaseItems?: RawPurchaseItemRow[];
  payments: RawSupplierPaymentRow[];
  accountNames: Record<string, string>;
  nowMs?: number;
  periodDays?: number;
}): {
  suppliers: SupplierSummaryItem[];
  kpis: SuppliersKpiSummary;
} {
  const nowMs = input.nowMs ?? Date.now();
  const periodDays = input.periodDays ?? 30;
  const periodStartMs = nowMs - periodDays * 24 * 60 * 60 * 1000;

  const paymentsByPurchase = new Map<string, SupplierPaymentItem[]>();
  let paidInPeriod = 0;

  for (const row of input.payments) {
    const reversed = row.status === "reversed" || Boolean(row.reversed_at);
    const amount = roundCurrency(Number(row.amount || 0));
    const item: SupplierPaymentItem = {
      id: row.id,
      purchaseId: row.purchase_id,
      supplierId: row.supplier_id,
      accountId: row.account_id,
      accountName: input.accountNames[row.account_id] ?? "Cuenta financiera",
      amount,
      paidAt: row.paid_at,
      reference: row.reference ?? null,
      note: row.note ?? null,
      reversed,
      reversedAt: row.reversed_at ?? null,
      reversalReason: row.reversal_reason ?? null,
      createdAt: row.created_at,
    };

    const existing = paymentsByPurchase.get(row.purchase_id);
    if (existing) {
      existing.push(item);
    } else {
      paymentsByPurchase.set(row.purchase_id, [item]);
    }

    if (!reversed) {
      const paidMs = Date.parse(row.paid_at);
      if (Number.isFinite(paidMs) && paidMs >= periodStartMs) {
        paidInPeriod = roundCurrency(paidInPeriod + amount);
      }
    }
  }

  const itemsByPurchase = new Map<string, PurchaseLineItemSummary[]>();
  for (const row of input.purchaseItems ?? []) {
    const item: PurchaseLineItemSummary = {
      id: row.id,
      purchaseId: row.purchase_id,
      productId: row.product_id,
      sku: row.sku_snapshot,
      name: row.name_snapshot,
      quantity: Math.max(0, Math.floor(Number(row.quantity || 0))),
      unitCost: roundCurrency(Number(row.unit_cost || 0)),
      lineTotal: roundCurrency(Number(row.line_total || 0)),
    };
    const existing = itemsByPurchase.get(row.purchase_id);
    if (existing) {
      existing.push(item);
    } else {
      itemsByPurchase.set(row.purchase_id, [item]);
    }
  }

  const purchasesBySupplier = new Map<string, SupplierObligationItem[]>();
  for (const row of input.purchases) {
    const payments = (paymentsByPurchase.get(row.id) ?? []).sort(
      (a, b) => Date.parse(b.paidAt) - Date.parse(a.paidAt)
    );
    const items = itemsByPurchase.get(row.id) ?? [];
    const totalUnitsReceived = items.reduce((acc, it) => acc + it.quantity, 0);
    const hasReceivedInventory = Boolean(row.received_at) || items.length > 0;
    const validPaidFromRows = roundCurrency(
      payments.filter((p) => !p.reversed).reduce((acc, p) => acc + p.amount, 0)
    );
    const total = roundCurrency(Number(row.total || 0));
    const paidTotal = payments.length > 0 ? validPaidFromRows : roundCurrency(Number(row.paid_total || 0));
    const computed = resolveObligationStatus({
      status: row.status,
      total,
      paidTotal,
      dueAt: row.due_at ?? null,
      nowMs,
    });

    const validPaymentsCount = payments.filter((p) => !p.reversed).length;
    const obligation: SupplierObligationItem = {
      id: row.id,
      supplierId: row.supplier_id,
      status: row.status,
      statusLabel: computed.statusLabel,
      total,
      paidTotal,
      remainingBalance: computed.remainingBalance,
      purchasedAt: row.purchased_at,
      dueAt: row.due_at ?? null,
      note: row.note ?? null,
      createdAt: row.created_at,
      cancelledAt: row.cancelled_at ?? null,
      cancelReason: row.cancel_reason ?? null,
      isOverdue: computed.isOverdue,
      isDueSoon: computed.isDueSoon,
      canPay: row.status === "received" && computed.remainingBalance > 0,
      canCancel:
        row.status === "received" &&
        validPaymentsCount === 0 &&
        paidTotal === 0 &&
        !hasReceivedInventory,
      invoiceNumber: row.invoice_number ?? null,
      invoiceDate: row.invoice_date ?? null,
      receivedAt: row.received_at ?? null,
      hasReceivedInventory,
      itemsCount: items.length,
      totalUnitsReceived,
      items,
      payments,
    };

    const list = purchasesBySupplier.get(row.supplier_id);
    if (list) {
      list.push(obligation);
    } else {
      purchasesBySupplier.set(row.supplier_id, [obligation]);
    }
  }

  let totalDebt = 0;
  let activeSuppliers = 0;
  let overdueObligationsCount = 0;
  const upcomingCandidates: NextDuePaymentSummary[] = [];
  const overdueCandidates: NextDuePaymentSummary[] = [];

  const suppliers: SupplierSummaryItem[] = input.suppliers.map((row) => {
    const obligations = (purchasesBySupplier.get(row.id) ?? []).sort(
      (a, b) => Date.parse(b.purchasedAt) - Date.parse(a.purchasedAt)
    );
    const validObligations = obligations.filter((o) => o.status === "received");
    const supplierDebt = roundCurrency(
      validObligations.reduce((acc, o) => acc + o.remainingBalance, 0)
    );
    const supplierPaid = roundCurrency(
      validObligations.reduce((acc, o) => acc + o.paidTotal, 0)
    );
    const openObligations = validObligations.filter((o) => o.remainingBalance > 0);
    const supplierOverdueCount = openObligations.filter((o) => o.isOverdue).length;
    const creditLimit = roundCurrency(Number(row.credit_limit || 0));
    const paymentTermsDays = Math.max(0, Math.floor(Number(row.payment_terms_days || 0)));

    const openWithDue = openObligations
      .filter((o) => Boolean(o.dueAt) && Number.isFinite(Date.parse(o.dueAt as string)))
      .sort((a, b) => Date.parse(a.dueAt as string) - Date.parse(b.dueAt as string));

    const nextOpenDue = openWithDue[0] ?? null;

    for (const obligation of openWithDue) {
      const entry: NextDuePaymentSummary = {
        purchaseId: obligation.id,
        supplierId: row.id,
        supplierName: row.name,
        dueAt: obligation.dueAt as string,
        remainingBalance: obligation.remainingBalance,
        isOverdue: obligation.isOverdue,
      };
      if (obligation.isOverdue) {
        overdueCandidates.push(entry);
      } else {
        upcomingCandidates.push(entry);
      }
    }

    if (row.active) activeSuppliers += 1;
    totalDebt = roundCurrency(totalDebt + supplierDebt);
    overdueObligationsCount += supplierOverdueCount;

    return {
      id: row.id,
      name: row.name,
      contactName: row.contact_name ?? null,
      phone: row.phone ?? null,
      creditLimit,
      paymentTermsDays,
      active: Boolean(row.active),
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? null,
      status: resolveSupplierStatus(obligations),
      totalDebt: supplierDebt,
      totalPaid: supplierPaid,
      availableCredit: computeAvailableCredit(creditLimit, supplierDebt),
      obligationsCount: validObligations.length,
      openObligationsCount: openObligations.length,
      overdueObligationsCount: supplierOverdueCount,
      nextDueAt: nextOpenDue?.dueAt ?? null,
      nextDueAmount: nextOpenDue?.remainingBalance ?? 0,
      obligations,
    };
  });

  upcomingCandidates.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  overdueCandidates.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));

  const nextDuePayment = upcomingCandidates[0] ?? overdueCandidates[0] ?? null;

  return {
    suppliers,
    kpis: {
      totalDebt,
      activeSuppliers,
      totalSuppliers: suppliers.length,
      overdueObligationsCount,
      paidInPeriod,
      periodDays,
      nextDuePayment,
    },
  };
}

export function validateSupplierAllocations(
  raw: unknown
): { ok: true; allocations: SupplierAllocationInput[]; total: number } | { ok: false; code: string } {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 10) {
    return { ok: false, code: "INVALID_PAYMENT_ALLOCATIONS" };
  }

  const seenAccounts = new Set<string>();
  const allocations: SupplierAllocationInput[] = [];
  let total = 0;

  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, code: "INVALID_PAYMENT_ALLOCATIONS" };
    }
    const row = item as Record<string, unknown>;
    const rawAccountId = typeof row.accountId === "string" ? row.accountId.trim().toLowerCase() : "";
    if (!UUID_REGEX.test(rawAccountId)) {
      return { ok: false, code: "INVALID_ACCOUNT_ID" };
    }
    if (seenAccounts.has(rawAccountId)) {
      return { ok: false, code: "DUPLICATE_PAYMENT_ACCOUNT" };
    }
    seenAccounts.add(rawAccountId);

    const parsedAmount =
      typeof row.amount === "number"
        ? row.amount
        : typeof row.amount === "string" && row.amount.trim().length > 0
          ? Number(row.amount.trim())
          : Number.NaN;

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 999999999999) {
      return { ok: false, code: "INVALID_PAYMENT_AMOUNT" };
    }

    const rounded = roundCurrency(parsedAmount);
    if (Math.abs(parsedAmount - rounded) > 0.0001) {
      return { ok: false, code: "INVALID_PAYMENT_AMOUNT" };
    }

    let reference: string | null = null;
    if (row.reference !== undefined && row.reference !== null && row.reference !== "") {
      if (typeof row.reference !== "string") {
        return { ok: false, code: "INVALID_PAYMENT_REFERENCE" };
      }
      const trimmedRef = row.reference.trim();
      if (trimmedRef.length > 120) {
        return { ok: false, code: "INVALID_PAYMENT_REFERENCE" };
      }
      reference = trimmedRef || null;
    }

    allocations.push({ accountId: rawAccountId, amount: rounded, reference });
    total = roundCurrency(total + rounded);
  }

  if (total <= 0) {
    return { ok: false, code: "INVALID_PAYMENT_AMOUNT" };
  }

  return { ok: true, allocations, total };
}

export function parseRequiredIdempotencyKey(
  raw: unknown
): { ok: true; value: string } | { ok: false; code: string } {
  if (typeof raw !== "string") {
    return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED" };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED" };
  }
  if (!IDEMPOTENCY_KEY_REGEX.test(trimmed)) {
    return { ok: false, code: "INVALID_IDEMPOTENCY_KEY" };
  }
  return { ok: true, value: trimmed };
}

export function parseOptionalIsoDate(
  raw: unknown,
  errorCode: string
): { ok: true; value: string | null } | { ok: false; code: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, code: errorCode };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) {
    return { ok: false, code: errorCode };
  }
  return { ok: true, value: new Date(parsed).toISOString() };
}

export function parseNonNegativeNumber(
  raw: unknown,
  defaultValue: number,
  maxValue = 999999999999
): { ok: true; value: number } | { ok: false } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: defaultValue };
  }
  const parsed = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxValue) {
    return { ok: false };
  }
  return { ok: true, value: roundCurrency(parsed) };
}

export function parsePositiveNumber(
  raw: unknown,
  maxValue = 999999999999
): { ok: true; value: number } | { ok: false } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: false };
  }
  const parsed = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > maxValue) {
    return { ok: false };
  }
  const rounded = roundCurrency(parsed);
  if (Math.abs(parsed - rounded) > 0.0001) {
    return { ok: false };
  }
  return { ok: true, value: rounded };
}

export function parsePaymentTermsDays(
  raw: unknown,
  defaultValue = 0
): { ok: true; value: number } | { ok: false } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: defaultValue };
  }
  const parsed = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 365) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}
