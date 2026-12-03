export type VoidActorRole = "owner" | "admin" | "operator" | "viewer";

export type VoidableOrderStatus =
  | "draft"
  | "pending_confirmation"
  | "confirmed"
  | "preparing"
  | "ready"
  | "delivered"
  | "cancelled"
  | "expired";

const IDEMPOTENCY_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;

export function canVoidPaidOrderRole(role: VoidActorRole): boolean {
  return role === "owner" || role === "admin";
}

export function isOrderEligibleForVoidAndRefund(input: {
  status: VoidableOrderStatus;
  remainingBalance: number;
  validPaymentsCount: number;
}): boolean {
  if (input.remainingBalance !== 0 || input.validPaymentsCount <= 0) return false;
  return (
    input.status === "confirmed" ||
    input.status === "preparing" ||
    input.status === "ready"
  );
}

export function isOrderVoidedAndRefunded(input: {
  status: VoidableOrderStatus;
  payments: Array<{ reversed: boolean }>;
}): boolean {
  return input.status === "cancelled" && input.payments.some((p) => p.reversed);
}

export function validateVoidAndRefundInput(input: {
  reason: unknown;
  idempotencyKey: unknown;
}):
  | { ok: true; reason: string; idempotencyKey: string }
  | { ok: false; code: string } {
  if (typeof input.reason !== "string") {
    return { ok: false, code: "VOID_REASON_REQUIRED" };
  }
  const cleanReason = input.reason.trim();
  if (cleanReason.length < 5 || cleanReason.length > 300) {
    return { ok: false, code: "VOID_REASON_REQUIRED" };
  }

  if (typeof input.idempotencyKey !== "string") {
    return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED" };
  }
  const cleanKey = input.idempotencyKey.trim();
  if (!cleanKey) {
    return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED" };
  }
  if (!IDEMPOTENCY_REGEX.test(cleanKey)) {
    return { ok: false, code: "INVALID_IDEMPOTENCY_KEY" };
  }

  return { ok: true, reason: cleanReason, idempotencyKey: cleanKey };
}

export function computeRecalculatedLastPurchaseAt(
  customerOrders: Array<{
    id: string;
    status: VoidableOrderStatus;
    confirmedAt: string | null;
    createdAt: string;
  }>,
  voidedOrderId: string
): string | null {
  let latestMs = -Infinity;
  let latestIso: string | null = null;

  for (const order of customerOrders) {
    if (order.id === voidedOrderId) continue;
    if (
      order.status !== "confirmed" &&
      order.status !== "preparing" &&
      order.status !== "ready" &&
      order.status !== "delivered"
    ) {
      continue;
    }
    const candidate = order.confirmedAt || order.createdAt;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = candidate;
    }
  }

  return latestIso;
}

export interface SimulatedVoidState {
  orderId: string;
  orderNumber: number;
  status: VoidableOrderStatus;
  total: number;
  voidIdempotencyKey: string | null;
  voidReason: string | null;
  payments: Array<{
    id: string;
    accountId: string;
    amount: number;
    status: "valid" | "reversed";
    originalMovementId: string;
  }>;
  financialMovements: Array<{
    id: string;
    direction: "inflow" | "outflow";
    source: "sale_payment" | "refund";
    accountId: string;
    amount: number;
    reversalOf: string | null;
  }>;
  inventoryBalances: Record<string, { onHand: number; reserved: number }>;
  inventoryMovements: Array<{
    id: string;
    productId: string;
    movementType: "sale" | "return_in";
    quantity: number;
    reversalOf: string | null;
  }>;
  reservations: Array<{
    id: string;
    productId: string;
    quantity: number;
    status: "active" | "converted" | "released" | "expired";
  }>;
}

export function simulateVoidPaidOrderAndRefund(
  state: SimulatedVoidState,
  input: {
    actorRole: VoidActorRole;
    reason: string;
    idempotencyKey: string;
  }
):
  | {
      ok: true;
      next: SimulatedVoidState;
      result: {
        orderId: string;
        orderNumber: number;
        status: "cancelled";
        refundedTotal: number;
        reversedPaymentsCount: number;
        restoredUnits: number;
        idempotentReplay: boolean;
      };
    }
  | { ok: false; code: string } {
  const parsed = validateVoidAndRefundInput({
    reason: input.reason,
    idempotencyKey: input.idempotencyKey,
  });
  if (!parsed.ok) return { ok: false, code: parsed.code };

  if (!canVoidPaidOrderRole(input.actorRole)) {
    return { ok: false, code: "ACTOR_ROLE_NOT_ALLOWED" };
  }

  if (state.voidIdempotencyKey && state.voidIdempotencyKey === parsed.idempotencyKey) {
    if (state.voidReason !== parsed.reason) {
      return { ok: false, code: "IDEMPOTENCY_PAYLOAD_CONFLICT" };
    }
    const refundedTotal = state.financialMovements
      .filter((m) => m.direction === "outflow" && m.source === "refund")
      .reduce((sum, m) => sum + m.amount, 0);
    const restoredUnits = state.inventoryMovements
      .filter((m) => m.movementType === "return_in")
      .reduce((sum, m) => sum + m.quantity, 0);
    return {
      ok: true,
      next: state,
      result: {
        orderId: state.orderId,
        orderNumber: state.orderNumber,
        status: "cancelled",
        refundedTotal,
        reversedPaymentsCount: state.payments.filter((p) => p.status === "reversed").length,
        restoredUnits,
        idempotentReplay: true,
      },
    };
  }

  if (state.status === "delivered") return { ok: false, code: "ORDER_ALREADY_DELIVERED" };
  if (state.status === "cancelled") return { ok: false, code: "ORDER_ALREADY_CANCELLED" };
  if (state.status !== "confirmed" && state.status !== "preparing" && state.status !== "ready") {
    return { ok: false, code: "ORDER_NOT_VOIDABLE" };
  }

  const validPayments = state.payments.filter((p) => p.status === "valid");
  const paidTotal = validPayments.reduce((sum, p) => sum + p.amount, 0);
  if (validPayments.length === 0 || paidTotal < state.total) {
    return { ok: false, code: "ORDER_PAYMENT_INCOMPLETE" };
  }

  const nextFinMovements = [...state.financialMovements];
  let refundedTotal = 0;

  for (const pay of validPayments) {
    if (nextFinMovements.some((m) => m.reversalOf === pay.originalMovementId)) {
      return { ok: false, code: "PAYMENT_ALREADY_REVERSED" };
    }
    nextFinMovements.push({
      id: `rev_fin_${pay.id}`,
      direction: "outflow",
      source: "refund",
      accountId: pay.accountId,
      amount: pay.amount,
      reversalOf: pay.originalMovementId,
    });
    refundedTotal += pay.amount;
  }

  const nextBalances: Record<string, { onHand: number; reserved: number }> = {};
  for (const [k, v] of Object.entries(state.inventoryBalances)) {
    nextBalances[k] = { ...v };
  }
  const nextInvMovements = [...state.inventoryMovements];
  let restoredUnits = 0;

  const saleMovements = state.inventoryMovements.filter(
    (m) => m.movementType === "sale" && m.reversalOf === null
  );
  for (const sale of saleMovements) {
    if (nextInvMovements.some((m) => m.reversalOf === sale.id)) {
      return { ok: false, code: "INVENTORY_ALREADY_RESTORED" };
    }
    const qty = Math.abs(sale.quantity);
    nextBalances[sale.productId].onHand += qty;
    // reserved MUST NOT increase
    nextInvMovements.push({
      id: `rev_inv_${sale.id}`,
      productId: sale.productId,
      movementType: "return_in",
      quantity: qty,
      reversalOf: sale.id,
    });
    restoredUnits += qty;
  }

  const nextState: SimulatedVoidState = {
    ...state,
    status: "cancelled",
    voidIdempotencyKey: parsed.idempotencyKey,
    voidReason: parsed.reason,
    payments: state.payments.map((p) =>
      p.status === "valid" ? { ...p, status: "reversed" } : p
    ),
    financialMovements: nextFinMovements,
    inventoryBalances: nextBalances,
    inventoryMovements: nextInvMovements,
    reservations: state.reservations.map((r) =>
      r.status === "converted" ? { ...r, status: "released" } : r
    ),
  };

  return {
    ok: true,
    next: nextState,
    result: {
      orderId: state.orderId,
      orderNumber: state.orderNumber,
      status: "cancelled",
      refundedTotal,
      reversedPaymentsCount: validPayments.length,
      restoredUnits,
      idempotentReplay: false,
    },
  };
}
