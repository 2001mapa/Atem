export type IntelligencePeriodPreset = "this_month" | "last_month" | "last_30_days" | "custom";

export interface BogotaDateRange {
  preset: IntelligencePeriodPreset;
  fromDate: string; // YYYY-MM-DD in America/Bogota
  toDate: string; // YYYY-MM-DD in America/Bogota
  startUtcIso: string; // inclusive
  endUtcIso: string; // inclusive
  daysCount: number;
  granularity: "day" | "week";
  previousFromDate: string;
  previousToDate: string;
  previousStartUtcIso: string;
  previousEndUtcIso: string;
}

export interface RawIntelligenceOrder {
  id: string;
  organization_id?: string;
  order_number: number | string;
  customer_id: string | null;
  customer_name_snapshot: string;
  channel: "retail" | "wholesale";
  status:
    | "draft"
    | "pending_confirmation"
    | "confirmed"
    | "preparing"
    | "ready"
    | "delivered"
    | "cancelled"
    | "expired";
  subtotal: number | string;
  discount_total: number | string;
  shipping_total: number | string;
  total: number | string;
  confirmed_at: string | null;
  created_at: string;
}

export interface RawIntelligenceOrderItem {
  order_id: string;
  product_id: string | null;
  sku_snapshot: string;
  name_snapshot: string;
  quantity: number | string;
  unit_price: number | string;
  unit_cost_snapshot: number | string | null;
  line_total: number | string;
}

export interface RawIntelligenceMovement {
  id: string;
  account_id: string;
  direction: "inflow" | "outflow" | "transfer";
  source:
    | "sale_payment"
    | "expense"
    | "supplier_payment"
    | "transfer"
    | "opening_balance"
    | "adjustment"
    | "refund";
  amount: number | string;
  occurred_at: string;
  source_table: string | null;
  source_id: string | null;
  reversal_of: string | null;
}

export interface RawIntelligenceAccount {
  id: string;
  name: string;
  account_type: string;
  active: boolean;
}

export interface RawIntelligenceCustomer {
  id: string;
  full_name: string;
  channel: "retail" | "wholesale";
  active: boolean;
  created_at: string;
}

export interface RawIntelligenceProduct {
  id: string;
  sku: string;
  name: string;
  active: boolean;
  track_inventory: boolean;
}

export interface RawIntelligenceInventoryBalance {
  product_id: string;
  on_hand: number | string;
  reserved: number | string;
}

export interface RawIntelligenceSupplier {
  id: string;
  name: string;
  active: boolean;
}

export interface RawIntelligencePurchase {
  id: string;
  supplier_id: string;
  status: string;
  total: number | string;
  paid_total: number | string;
  due_at: string | null;
}

export interface RawIntelligenceSupplierPayment {
  id: string;
  supplier_id: string;
  amount: number | string;
  paid_at: string;
  status?: string | null;
  reversed_at?: string | null;
}

export interface TimeSeriesPoint {
  key: string;
  label: string;
  retail: number;
  wholesale: number;
  total: number;
}

export interface IntelligencePayload {
  period: BogotaDateRange;
  generatedAt: string;
  sales: {
    confirmedTotal: number;
    previousConfirmedTotal: number;
    variationPercent: number | null;
    retailTotal: number;
    wholesaleTotal: number;
    confirmedOrdersCount: number;
    retailOrdersCount: number;
    wholesaleOrdersCount: number;
    channelDistribution: {
      retailAmount: number;
      retailPercent: number;
      wholesaleAmount: number;
      wholesalePercent: number;
    };
    grossMargin: {
      available: boolean;
      amount: number | null;
      percent: number | null;
      productsSalesTotal: number;
      shippingCollectedTotal: number;
      historicalCostTotal: number | null;
      reason: string | null;
    };
  };
  pendingOrders: {
    count: number;
    total: number;
    retailCount: number;
    retailTotal: number;
    wholesaleCount: number;
    wholesaleTotal: number;
  };
  orderStatuses: {
    pending_confirmation: number;
    confirmed: number;
    preparing: number;
    ready: number;
    delivered: number;
    cancelled: number;
    expired: number;
  };
  cashflow: {
    customerGrossInflow: number;
    customerRefunds: number;
    customerNetCollected: number;
    supplierGrossOutflow: number;
    supplierReversals: number;
    supplierNetPaid: number;
    operatingExpenses: number;
    hasOperatingExpensesModule: boolean;
    registeredNetFlow: number;
  };
  chart: {
    granularity: "day" | "week";
    points: TimeSeriesPoint[];
  };
  customers: {
    activeCount: number;
    newInPeriodCount: number;
    withConfirmedPurchasesCount: number;
    repeatCustomersCount: number;
    topCustomers: Array<{
      customerId: string | null;
      name: string;
      channel: "retail" | "wholesale";
      ordersCount: number;
      total: number;
    }>;
  };
  products: {
    topByUnits: Array<{
      productId: string | null;
      sku: string;
      name: string;
      units: number;
      revenue: number;
    }>;
    topByRevenue: Array<{
      productId: string | null;
      sku: string;
      name: string;
      units: number;
      revenue: number;
    }>;
    lowStockCount: number;
    outOfStockCount: number;
    lowStockAlerts: Array<{
      productId: string;
      sku: string;
      name: string;
      onHand: number;
      reserved: number;
      available: number;
    }>;
    stagnantInventoryNote: string;
  };
  suppliers: {
    currentDebt: number;
    overdueObligationsCount: number;
    nextDue: {
      supplierId: string;
      supplierName: string;
      dueAt: string;
      remainingBalance: number;
      isOverdue: boolean;
    } | null;
    netPaidInPeriod: number;
    topSuppliersByNetPaid: Array<{
      supplierId: string;
      name: string;
      netPaid: number;
    }>;
  };
  accounts: Array<{
    id: string;
    name: string;
    accountType: string;
    inflows: number;
    outflows: number;
    registeredNetFlow: number;
  }>;
}

const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000; // America/Bogota is fixed UTC-5 (no DST)
const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CUSTOM_DAYS = 366;
const LOW_STOCK_THRESHOLD = 5;

const CONFIRMED_SALE_STATUSES = new Set(["confirmed", "preparing", "ready", "delivered"]);

export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Converts a UTC Date or ISO timestamp into a YYYY-MM-DD calendar date in America/Bogota (UTC-5).
 */
export function toBogotaDateKey(utcDateOrIso: Date | string): string {
  const ms = typeof utcDateOrIso === "string" ? Date.parse(utcDateOrIso) : utcDateOrIso.getTime();
  if (!Number.isFinite(ms)) return "";
  return new Date(ms - BOGOTA_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Parses YYYY-MM-DD strictly and returns UTC midnight ms for calendar math (or NaN if invalid).
 */
function parseCalendarDateUtcMs(dateStr: string): number {
  if (!ISO_DATE_REGEX.test(dateStr)) return Number.NaN;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return Number.NaN;
  }
  return dt.getTime();
}

function addCalendarDays(dateStr: string, deltaDays: number): string {
  const baseMs = parseCalendarDateUtcMs(dateStr);
  return new Date(baseMs + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Converts inclusive Bogota local dates [fromDate, toDate] to UTC ISO bounds.
 * Bogota 00:00:00.000-05:00 => UTC 05:00:00.000Z
 * Bogota 23:59:59.999-05:00 => next UTC day 04:59:59.999Z
 */
export function bogotaDateStartUtcIso(dateStr: string): string {
  const utcMidnight = parseCalendarDateUtcMs(dateStr);
  return new Date(utcMidnight + BOGOTA_OFFSET_MS).toISOString();
}

export function bogotaDateEndUtcIso(dateStr: string): string {
  const utcMidnight = parseCalendarDateUtcMs(dateStr);
  return new Date(utcMidnight + DAY_MS + BOGOTA_OFFSET_MS - 1).toISOString();
}

export function resolveBogotaPeriod(input: {
  period?: string | null;
  from?: string | null;
  to?: string | null;
  now?: Date;
}): { ok: true; range: BogotaDateRange } | { ok: false; code: string } {
  const now = input.now ?? new Date();
  const todayBogota = toBogotaDateKey(now);
  const [todayY, todayM] = todayBogota.split("-").map(Number);
  const rawPeriod = (input.period ?? "this_month").trim();

  if (
    rawPeriod !== "this_month" &&
    rawPeriod !== "last_month" &&
    rawPeriod !== "last_30_days" &&
    rawPeriod !== "custom"
  ) {
    return { ok: false, code: "INVALID_PERIOD" };
  }

  let fromDate: string;
  let toDate: string;

  if (rawPeriod === "this_month") {
    fromDate = `${todayY}-${String(todayM).padStart(2, "0")}-01`;
    toDate = todayBogota;
  } else if (rawPeriod === "last_month") {
    const prevMonthYear = todayM === 1 ? todayY - 1 : todayY;
    const prevMonth = todayM === 1 ? 12 : todayM - 1;
    const lastDayPrevMonth = new Date(Date.UTC(prevMonthYear, prevMonth, 0)).getUTCDate();
    fromDate = `${prevMonthYear}-${String(prevMonth).padStart(2, "0")}-01`;
    toDate = `${prevMonthYear}-${String(prevMonth).padStart(2, "0")}-${String(lastDayPrevMonth).padStart(2, "0")}`;
  } else if (rawPeriod === "last_30_days") {
    fromDate = addCalendarDays(todayBogota, -29);
    toDate = todayBogota;
  } else {
    const rawFrom = input.from?.trim() ?? "";
    const rawTo = input.to?.trim() ?? "";
    const fromMs = parseCalendarDateUtcMs(rawFrom);
    const toMs = parseCalendarDateUtcMs(rawTo);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
      return { ok: false, code: "INVALID_DATE_RANGE" };
    }
    if (fromMs > toMs) {
      return { ok: false, code: "INVALID_DATE_RANGE" };
    }
    const spanDays = Math.floor((toMs - fromMs) / DAY_MS) + 1;
    if (spanDays > MAX_CUSTOM_DAYS) {
      return { ok: false, code: "DATE_RANGE_TOO_LARGE" };
    }
    fromDate = rawFrom;
    toDate = rawTo;
  }

  const daysCount =
    Math.floor((parseCalendarDateUtcMs(toDate) - parseCalendarDateUtcMs(fromDate)) / DAY_MS) + 1;
  const previousToDate = addCalendarDays(fromDate, -1);
  const previousFromDate = addCalendarDays(previousToDate, -(daysCount - 1));
  const granularity: "day" | "week" = daysCount > 45 ? "week" : "day";

  return {
    ok: true,
    range: {
      preset: rawPeriod,
      fromDate,
      toDate,
      startUtcIso: bogotaDateStartUtcIso(fromDate),
      endUtcIso: bogotaDateEndUtcIso(toDate),
      daysCount,
      granularity,
      previousFromDate,
      previousToDate,
      previousStartUtcIso: bogotaDateStartUtcIso(previousFromDate),
      previousEndUtcIso: bogotaDateEndUtcIso(previousToDate),
    },
  };
}

function isWithinRange(iso: string | null | undefined, startMs: number, endMs: number): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
}

function getBogotaWeekStart(dateKey: string): string {
  const ms = parseCalendarDateUtcMs(dateKey);
  const dow = new Date(ms).getUTCDay(); // 0=Sun..6=Sat
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  return addCalendarDays(dateKey, offsetToMonday);
}

function formatShortBogotaLabel(dateKey: string, granularity: "day" | "week"): string {
  const [, m, d] = dateKey.split("-");
  const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const mLabel = months[Math.max(0, Number(m) - 1)] ?? m;
  return granularity === "week" ? `Sem ${Number(d)} ${mLabel}` : `${Number(d)} ${mLabel}`;
}

export function buildIntelligenceReport(input: {
  period: BogotaDateRange;
  orders: RawIntelligenceOrder[];
  orderItems: RawIntelligenceOrderItem[];
  movements: RawIntelligenceMovement[];
  accounts: RawIntelligenceAccount[];
  customers: RawIntelligenceCustomer[];
  products: RawIntelligenceProduct[];
  inventoryBalances: RawIntelligenceInventoryBalance[];
  suppliers: RawIntelligenceSupplier[];
  purchases: RawIntelligencePurchase[];
  supplierPayments: RawIntelligenceSupplierPayment[];
  nowMs?: number;
}): IntelligencePayload {
  const nowMs = input.nowMs ?? Date.now();
  const startMs = Date.parse(input.period.startUtcIso);
  const endMs = Date.parse(input.period.endUtcIso);
  const prevStartMs = Date.parse(input.period.previousStartUtcIso);
  const prevEndMs = Date.parse(input.period.previousEndUtcIso);

  // Index order items by order_id
  const itemsByOrder = new Map<string, RawIntelligenceOrderItem[]>();
  for (const item of input.orderItems) {
    const list = itemsByOrder.get(item.order_id);
    if (list) list.push(item);
    else itemsByOrder.set(item.order_id, [item]);
  }

  // 1. Sales & Order statuses
  let confirmedTotal = 0;
  let previousConfirmedTotal = 0;
  let retailTotal = 0;
  let wholesaleTotal = 0;
  let confirmedOrdersCount = 0;
  let retailOrdersCount = 0;
  let wholesaleOrdersCount = 0;

  let historicalCostTotal = 0;
  let productsSalesTotal = 0;
  let shippingCollectedTotal = 0;
  let hasReliableHistoricalCost = true;
  let confirmedItemsCount = 0;

  const pendingOrders = {
    count: 0,
    total: 0,
    retailCount: 0,
    retailTotal: 0,
    wholesaleCount: 0,
    wholesaleTotal: 0,
  };

  const orderStatuses = {
    pending_confirmation: 0,
    confirmed: 0,
    preparing: 0,
    ready: 0,
    delivered: 0,
    cancelled: 0,
    expired: 0,
  };

  // Time series buckets
  const bucketsMap = new Map<string, TimeSeriesPoint>();
  if (input.period.granularity === "day") {
    for (let i = 0; i < input.period.daysCount; i++) {
      const key = addCalendarDays(input.period.fromDate, i);
      bucketsMap.set(key, {
        key,
        label: formatShortBogotaLabel(key, "day"),
        retail: 0,
        wholesale: 0,
        total: 0,
      });
    }
  } else {
    let cursor = getBogotaWeekStart(input.period.fromDate);
    const endMsCal = parseCalendarDateUtcMs(input.period.toDate);
    while (parseCalendarDateUtcMs(cursor) <= endMsCal) {
      bucketsMap.set(cursor, {
        key: cursor,
        label: formatShortBogotaLabel(cursor, "week"),
        retail: 0,
        wholesale: 0,
        total: 0,
      });
      cursor = addCalendarDays(cursor, 7);
    }
  }

  // Customer & product aggregations for confirmed sales in period
  const customerSalesMap = new Map<
    string,
    {
      customerId: string | null;
      name: string;
      channel: "retail" | "wholesale";
      ordersCount: number;
      total: number;
    }
  >();
  const productSalesMap = new Map<
    string,
    {
      productId: string | null;
      sku: string;
      name: string;
      units: number;
      revenue: number;
    }
  >();

  // Global customer confirmed count (for repeat customers / recompra)
  const customerLifetimeConfirmedCount = new Map<string, number>();

  for (const order of input.orders) {
    const orderTotal = round2(Number(order.total || 0));
    const isConfirmedSale = CONFIRMED_SALE_STATUSES.has(order.status);

    // Current pending orders (snapshot of open pending_confirmation regardless of date, or in period)
    if (order.status === "pending_confirmation") {
      pendingOrders.count += 1;
      pendingOrders.total = round2(pendingOrders.total + orderTotal);
      if (order.channel === "wholesale") {
        pendingOrders.wholesaleCount += 1;
        pendingOrders.wholesaleTotal = round2(pendingOrders.wholesaleTotal + orderTotal);
      } else {
        pendingOrders.retailCount += 1;
        pendingOrders.retailTotal = round2(pendingOrders.retailTotal + orderTotal);
      }
    }

    if (isConfirmedSale && order.customer_id) {
      customerLifetimeConfirmedCount.set(
        order.customer_id,
        (customerLifetimeConfirmedCount.get(order.customer_id) ?? 0) + 1
      );
    }

    // Order status counts in selected period (by created_at)
    if (isWithinRange(order.created_at, startMs, endMs)) {
      if (order.status !== "draft" && order.status in orderStatuses) {
        orderStatuses[order.status as keyof typeof orderStatuses] += 1;
      }
    }

    // Confirmed sales in period (by confirmed_at ?? created_at)
    if (isConfirmedSale) {
      const effectiveAt = order.confirmed_at || order.created_at;
      if (isWithinRange(effectiveAt, startMs, endMs)) {
        confirmedTotal = round2(confirmedTotal + orderTotal);
        productsSalesTotal = round2(
          productsSalesTotal + Math.max(0, Number(order.subtotal || 0) - Number(order.discount_total || 0))
        );
        shippingCollectedTotal = round2(shippingCollectedTotal + Math.max(0, Number(order.shipping_total || 0)));
        confirmedOrdersCount += 1;
        if (order.channel === "wholesale") {
          wholesaleTotal = round2(wholesaleTotal + orderTotal);
          wholesaleOrdersCount += 1;
        } else {
          retailTotal = round2(retailTotal + orderTotal);
          retailOrdersCount += 1;
        }

        // Chart bucket
        const localDay = toBogotaDateKey(effectiveAt);
        const bucketKey =
          input.period.granularity === "week" ? getBogotaWeekStart(localDay) : localDay;
        const bucket = bucketsMap.get(bucketKey);
        if (bucket) {
          if (order.channel === "wholesale") {
            bucket.wholesale = round2(bucket.wholesale + orderTotal);
          } else {
            bucket.retail = round2(bucket.retail + orderTotal);
          }
          bucket.total = round2(bucket.retail + bucket.wholesale);
        }

        // Customer sales aggregation
        const custKey = order.customer_id ?? `anon:${order.customer_name_snapshot}`;
        const existingCust = customerSalesMap.get(custKey);
        if (existingCust) {
          existingCust.ordersCount += 1;
          existingCust.total = round2(existingCust.total + orderTotal);
        } else {
          customerSalesMap.set(custKey, {
            customerId: order.customer_id,
            name: order.customer_name_snapshot || "Cliente",
            channel: order.channel,
            ordersCount: 1,
            total: orderTotal,
          });
        }

        // Items aggregation & historical cost check
        const items = itemsByOrder.get(order.id) ?? [];
        if (items.length === 0) {
          hasReliableHistoricalCost = false;
        }
        for (const item of items) {
          const qty = Number(item.quantity || 0);
          const rev = round2(Number(item.line_total || 0));
          const unitCost = Number(item.unit_cost_snapshot ?? 0);
          confirmedItemsCount += 1;
          if (!Number.isFinite(unitCost) || unitCost <= 0) {
            hasReliableHistoricalCost = false;
          } else {
            historicalCostTotal = round2(historicalCostTotal + unitCost * qty);
          }

          const prodKey = item.product_id ?? `sku:${item.sku_snapshot}`;
          const existingProd = productSalesMap.get(prodKey);
          if (existingProd) {
            existingProd.units += qty;
            existingProd.revenue = round2(existingProd.revenue + rev);
          } else {
            productSalesMap.set(prodKey, {
              productId: item.product_id,
              sku: item.sku_snapshot,
              name: item.name_snapshot,
              units: qty,
              revenue: rev,
            });
          }
        }
      } else if (isWithinRange(effectiveAt, prevStartMs, prevEndMs)) {
        previousConfirmedTotal = round2(previousConfirmedTotal + orderTotal);
      }
    }
  }

  const variationPercent =
    previousConfirmedTotal > 0
      ? round2(((confirmedTotal - previousConfirmedTotal) / previousConfirmedTotal) * 100)
      : null;

  const retailPercent =
    confirmedTotal > 0 ? round2((retailTotal / confirmedTotal) * 100) : 0;
  const wholesalePercent =
    confirmedTotal > 0 ? round2((wholesaleTotal / confirmedTotal) * 100) : 0;

  const grossMarginAvailable =
    confirmedOrdersCount > 0 && confirmedItemsCount > 0 && hasReliableHistoricalCost;
  const grossMarginAmount = grossMarginAvailable
    ? round2(confirmedTotal - historicalCostTotal)
    : null;
  const grossMarginPercent =
    grossMarginAvailable && confirmedTotal > 0 && grossMarginAmount !== null
      ? round2((grossMarginAmount / confirmedTotal) * 100)
      : null;

  // 2. Cashflow & Financial Accounts (strictly from financial_movements in period)
  let customerGrossInflow = 0;
  let customerRefunds = 0;
  let supplierGrossOutflow = 0;
  let supplierReversals = 0;
  let operatingExpenses = 0;

  const accountFlows = new Map<string, { inflows: number; outflows: number }>();
  for (const acc of input.accounts) {
    if (acc.active) {
      accountFlows.set(acc.id, { inflows: 0, outflows: 0 });
    }
  }

  for (const mov of input.movements) {
    if (!isWithinRange(mov.occurred_at, startMs, endMs)) continue;
    const amt = round2(Number(mov.amount || 0));

    // Per-account flow
    const accFlow = accountFlows.get(mov.account_id);
    if (accFlow) {
      if (mov.direction === "inflow") {
        accFlow.inflows = round2(accFlow.inflows + amt);
      } else if (mov.direction === "outflow") {
        accFlow.outflows = round2(accFlow.outflows + amt);
      }
    }

    // Strict financial definitions separating customer refunds vs supplier reversals
    if (mov.direction === "inflow" && mov.source === "sale_payment") {
      customerGrossInflow = round2(customerGrossInflow + amt);
    } else if (
      mov.direction === "outflow" &&
      mov.source === "refund" &&
      mov.source_table === "payments"
    ) {
      customerRefunds = round2(customerRefunds + amt);
    } else if (mov.direction === "outflow" && mov.source === "supplier_payment") {
      supplierGrossOutflow = round2(supplierGrossOutflow + amt);
    } else if (
      mov.direction === "inflow" &&
      mov.source === "refund" &&
      mov.source_table === "supplier_payments"
    ) {
      supplierReversals = round2(supplierReversals + amt);
    } else if (mov.direction === "outflow" && mov.source === "expense") {
      operatingExpenses = round2(operatingExpenses + amt);
    }
  }

  const customerNetCollected = round2(customerGrossInflow - customerRefunds);
  const supplierNetPaid = round2(supplierGrossOutflow - supplierReversals);
  const registeredNetFlow = round2(customerNetCollected - supplierNetPaid - operatingExpenses);

  // 3. Customers summary
  const activeCustomersCount = input.customers.filter((c) => c.active).length;
  const newCustomersInPeriod = input.customers.filter((c) =>
    isWithinRange(c.created_at, startMs, endMs)
  ).length;
  let repeatCustomersCount = 0;
  for (const count of customerLifetimeConfirmedCount.values()) {
    if (count >= 2) repeatCustomersCount += 1;
  }

  const topCustomers = [...customerSalesMap.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);

  // 4. Products & Inventory alerts
  const allProductSales = [...productSalesMap.values()];
  const topByUnits = [...allProductSales]
    .sort((a, b) => b.units - a.units || b.revenue - a.revenue)
    .slice(0, 5);
  const topByRevenue = [...allProductSales]
    .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
    .slice(0, 5);

  const balanceByProduct = new Map<string, { onHand: number; reserved: number }>();
  for (const b of input.inventoryBalances) {
    balanceByProduct.set(b.product_id, {
      onHand: Number(b.on_hand || 0),
      reserved: Number(b.reserved || 0),
    });
  }

  let lowStockCount = 0;
  let outOfStockCount = 0;
  const lowStockAlerts: IntelligencePayload["products"]["lowStockAlerts"] = [];

  for (const prod of input.products) {
    if (!prod.active || !prod.track_inventory) continue;
    const bal = balanceByProduct.get(prod.id) ?? { onHand: 0, reserved: 0 };
    const available = Math.max(0, bal.onHand - bal.reserved);
    if (available <= 0) {
      outOfStockCount += 1;
    } else if (available <= LOW_STOCK_THRESHOLD) {
      lowStockCount += 1;
      lowStockAlerts.push({
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        onHand: bal.onHand,
        reserved: bal.reserved,
        available,
      });
    }
  }
  lowStockAlerts.sort((a, b) => a.available - b.available || a.name.localeCompare(b.name));

  // 5. Suppliers summary
  const supplierNames = new Map<string, string>();
  for (const sup of input.suppliers) {
    supplierNames.set(sup.id, sup.name);
  }

  let currentSupplierDebt = 0;
  let overdueObligationsCount = 0;
  const upcomingDue: Array<{
    supplierId: string;
    supplierName: string;
    dueAt: string;
    remainingBalance: number;
    isOverdue: boolean;
  }> = [];
  const overdueDue: typeof upcomingDue = [];

  for (const pu of input.purchases) {
    if (pu.status !== "received") continue;
    const bal = Math.max(0, round2(Number(pu.total || 0) - Number(pu.paid_total || 0)));
    if (bal <= 0) continue;
    currentSupplierDebt = round2(currentSupplierDebt + bal);
    const dueMs = pu.due_at ? Date.parse(pu.due_at) : Number.NaN;
    if (Number.isFinite(dueMs)) {
      const isOverdue = dueMs < nowMs;
      if (isOverdue) overdueObligationsCount += 1;
      const entry = {
        supplierId: pu.supplier_id,
        supplierName: supplierNames.get(pu.supplier_id) ?? "Proveedor",
        dueAt: pu.due_at as string,
        remainingBalance: bal,
        isOverdue,
      };
      if (isOverdue) overdueDue.push(entry);
      else upcomingDue.push(entry);
    }
  }

  upcomingDue.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  overdueDue.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  const nextDue = upcomingDue[0] ?? overdueDue[0] ?? null;

  // Top 5 suppliers by net valid payments in period
  const netPaidBySupplier = new Map<string, number>();
  for (const sp of input.supplierPayments) {
    const isReversed = sp.status === "reversed" || Boolean(sp.reversed_at);
    if (isReversed) continue;
    if (!isWithinRange(sp.paid_at, startMs, endMs)) continue;
    const amt = round2(Number(sp.amount || 0));
    netPaidBySupplier.set(sp.supplier_id, round2((netPaidBySupplier.get(sp.supplier_id) ?? 0) + amt));
  }

  const topSuppliersByNetPaid = [...netPaidBySupplier.entries()]
    .map(([supplierId, netPaid]) => ({
      supplierId,
      name: supplierNames.get(supplierId) ?? "Proveedor",
      netPaid,
    }))
    .sort((a, b) => b.netPaid - a.netPaid)
    .slice(0, 5);

  // 6. Accounts summary
  const accountsSummary = input.accounts
    .filter((acc) => acc.active)
    .map((acc) => {
      const flow = accountFlows.get(acc.id) ?? { inflows: 0, outflows: 0 };
      return {
        id: acc.id,
        name: acc.name,
        accountType: acc.account_type,
        inflows: flow.inflows,
        outflows: flow.outflows,
        registeredNetFlow: round2(flow.inflows - flow.outflows),
      };
    });

  return {
    period: input.period,
    generatedAt: new Date(nowMs).toISOString(),
    sales: {
      confirmedTotal,
      previousConfirmedTotal,
      variationPercent,
      retailTotal,
      wholesaleTotal,
      confirmedOrdersCount,
      retailOrdersCount,
      wholesaleOrdersCount,
      channelDistribution: {
        retailAmount: retailTotal,
        retailPercent,
        wholesaleAmount: wholesaleTotal,
        wholesalePercent,
      },
      grossMargin: {
        available: grossMarginAvailable,
        amount: grossMarginAmount,
        percent: grossMarginPercent,
        productsSalesTotal,
        shippingCollectedTotal,
        historicalCostTotal: grossMarginAvailable ? historicalCostTotal : null,
        reason: grossMarginAvailable
          ? null
          : confirmedOrdersCount === 0
            ? "Sin ventas confirmadas en el periodo."
            : "No disponible con los datos actuales (faltan costos históricos confiables por línea).",
      },
    },
    pendingOrders,
    orderStatuses,
    cashflow: {
      customerGrossInflow,
      customerRefunds,
      customerNetCollected,
      supplierGrossOutflow,
      supplierReversals,
      supplierNetPaid,
      operatingExpenses,
      hasOperatingExpensesModule: operatingExpenses > 0,
      registeredNetFlow,
    },
    chart: {
      granularity: input.period.granularity,
      points: [...bucketsMap.values()],
    },
    customers: {
      activeCount: activeCustomersCount,
      newInPeriodCount: newCustomersInPeriod,
      withConfirmedPurchasesCount: customerSalesMap.size,
      repeatCustomersCount,
      topCustomers,
    },
    products: {
      topByUnits,
      topByRevenue,
      lowStockCount,
      outOfStockCount,
      lowStockAlerts: lowStockAlerts.slice(0, 8),
      stagnantInventoryNote:
        "Los días sin movimiento no pueden calcularse con certeza para productos sin historial completo de entradas/salidas.",
    },
    suppliers: {
      currentDebt: currentSupplierDebt,
      overdueObligationsCount,
      nextDue,
      netPaidInPeriod: supplierNetPaid,
      topSuppliersByNetPaid,
    },
    accounts: accountsSummary,
  };
}
