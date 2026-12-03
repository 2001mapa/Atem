export type OrderPaymentStatus = "unpaid" | "partially_paid" | "paid";

export type ValidatedPaymentAllocation = {
  accountId: string;
  amount: number;
  reference: string | null;
};

export type PaymentValidationResult =
  | { ok: true; allocations: ValidatedPaymentAllocation[]; totalAmount: number }
  | { ok: false; code: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_REGEX = /^[A-Za-z0-9._:-]{8,120}$/;
const CONFIRMED_STATUSES = new Set(["confirmed", "preparing", "ready", "delivered"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUuidValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

function parseOptionalRef(
  value: unknown,
  maxLength: number
): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > maxLength) return { ok: false };
  return { ok: true, value: trimmed };
}

export function resolveOrderPaymentStatus(params: {
  orderTotal: number;
  paidTotal: number;
  status: string;
}): OrderPaymentStatus {
  const { orderTotal, paidTotal, status } = params;
  if (CONFIRMED_STATUSES.has(status) || (orderTotal > 0 && paidTotal >= orderTotal)) {
    return "paid";
  }
  if (paidTotal > 0) {
    return "partially_paid";
  }
  return "unpaid";
}

export function validatePaymentAllocations(raw: unknown): PaymentValidationResult {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 10) {
    return { ok: false, code: "INVALID_PAYMENT_ALLOCATIONS" };
  }

  const seenAccounts = new Set<string>();
  const allocations: ValidatedPaymentAllocation[] = [];
  let totalAmount = 0;

  for (const item of raw) {
    if (!isPlainRecord(item)) {
      return { ok: false, code: "INVALID_PAYMENT_ALLOCATIONS" };
    }

    const accountId = parseUuidValue(item.accountId);
    if (!accountId) {
      return { ok: false, code: "INVALID_ACCOUNT_ID" };
    }
    if (seenAccounts.has(accountId)) {
      return { ok: false, code: "DUPLICATE_PAYMENT_ACCOUNT" };
    }
    seenAccounts.add(accountId);

    const rawAmount = item.amount;
    const numericAmount =
      typeof rawAmount === "number"
        ? rawAmount
        : typeof rawAmount === "string" && rawAmount.trim() !== ""
          ? Number(rawAmount)
          : Number.NaN;

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return { ok: false, code: "INVALID_PAYMENT_AMOUNT" };
    }

    const rounded = Math.round(numericAmount * 100) / 100;
    if (rounded <= 0) {
      return { ok: false, code: "INVALID_PAYMENT_AMOUNT" };
    }

    const refResult = parseOptionalRef(item.reference, 80);
    if (!refResult.ok) {
      return { ok: false, code: "INVALID_REFERENCE" };
    }

    allocations.push({
      accountId,
      amount: rounded,
      reference: refResult.value,
    });
    totalAmount = Math.round((totalAmount + rounded) * 100) / 100;
  }

  return { ok: true, allocations, totalAmount };
}

export function parseOptionalPaidAt(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; code: "INVALID_PAID_AT" } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_PAID_AT" };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    return { ok: false, code: "INVALID_PAID_AT" };
  }
  return { ok: true, value: new Date(parsed).toISOString() };
}

export function parseRequiredIdempotencyKey(
  raw: unknown
):
  | { ok: true; value: string }
  | { ok: false; code: "IDEMPOTENCY_KEY_REQUIRED" | "INVALID_IDEMPOTENCY_KEY" } {
  if (raw === undefined || raw === null) {
    return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED" };
  }
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_IDEMPOTENCY_KEY" };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED" };
  }
  if (!IDEMPOTENCY_REGEX.test(trimmed)) {
    return { ok: false, code: "INVALID_IDEMPOTENCY_KEY" };
  }
  return { ok: true, value: trimmed };
}

export function parseOptionalIdempotencyKey(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; code: "INVALID_IDEMPOTENCY_KEY" } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_IDEMPOTENCY_KEY" };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!IDEMPOTENCY_REGEX.test(trimmed)) {
    return { ok: false, code: "INVALID_IDEMPOTENCY_KEY" };
  }
  return { ok: true, value: trimmed };
}

export function isValidPaymentRow(row: {
  status?: string | null;
  reversed_at?: string | null;
}): boolean {
  if (row.status === "reversed") return false;
  if (row.reversed_at) return false;
  return true;
}
