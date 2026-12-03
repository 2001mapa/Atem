"use client";

import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Copy,
  CreditCard,
  Download,
  FileText,
  History,
  Lock,
  MessageCircle,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShoppingBag,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AdminRole } from "@/lib/auth/admin";
import {
  canManageOrders,
  type AdminOrderListItem,
  type AdminOrdersSummary,
  type OrderChannel,
  type OrderStatus,
} from "@/lib/orders/domain";
import {
  buildCustomerStatusWhatsAppMessage,
  buildOrderReceiptData,
  buildPaymentReminderWhatsAppMessage,
  buildValidatedWhatsAppUrl,
  canGenerateOrderReceipt,
  formatCopAmount,
  getFinancialStatusLabel,
  getNextOperationalAction,
  getOperationalStatusLabel,
  getOrderProgressSteps,
  getShortOperationalStatusLabel,
  type OperationalTransitionAction,
} from "@/lib/orders/receipt";
import { downloadReceiptPng, shareOrDownloadReceipt } from "@/lib/orders/receipt-canvas";
import {
  canVoidPaidOrderRole,
  isOrderEligibleForVoidAndRefund,
  isOrderVoidedAndRefunded,
} from "@/lib/orders/void-refund";
import { buildCustomerWhatsAppUrl, formatOrderChannelLabel } from "@/lib/orders/whatsapp";

type FinancialAccount = {
  id: string;
  name: string;
  accountType: string;
};

type PaymentAllocationRow = {
  rowKey: string;
  accountId: string;
  amount: string;
  reference: string;
};

type OrderDetailItem = {
  id: string;
  productId: string | null;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

type OrderReservation = {
  id: string;
  product_id: string;
  quantity: number;
  status: string;
  expires_at: string;
  converted_at: string | null;
  released_at: string | null;
};

type OrderPayment = {
  id: string;
  accountId: string;
  accountName: string;
  accountType: string;
  amount: number;
  paidAt: string;
  reference: string | null;
  note: string | null;
  reversed: boolean;
  reversedAt: string | null;
  reversalReason: string | null;
};

type OrderHistoryEntry = {
  id: number;
  action: string;
  actorId: string | null;
  afterData: Record<string, unknown> | null;
  createdAt: string;
};

type OrderDetailResponse = {
  order: AdminOrderListItem & {
    source: string;
    notes: string | null;
    paidTotal: number;
    remainingBalance: number;
  };
  items: OrderDetailItem[];
  reservations: OrderReservation[];
  payments: OrderPayment[];
  history: OrderHistoryEntry[];
  accounts: FinancialAccount[];
};

type DrawerSubview =
  | "summary"
  | "register-payment"
  | "payment-history"
  | "reverse-payment"
  | "cancel-order"
  | "void-and-refund"
  | "receipt";

const HISTORY_LABELS: Record<string, string> = {
  "order.submitted_by_portal": "Pedido recibido desde catálogo",
  "order.reviewed": "Pedido revisado",
  "order.payment_recorded": "Pago completo registrado",
  "order.partial_payment_recorded": "Abono parcial registrado",
  "order.payment_completed": "Pago completado",
  "order.payment_reversed": "Abono revertido",
  "order.status_updated": "Estado operativo actualizado",
  "order.cancelled": "Pedido cancelado",
  "order.paid_order_voided_and_refunded": "Venta anulada y reembolsada",
};

const ACTION_ERRORS: Record<string, string> = {
  ORDER_NOT_FOUND: "No se encontró el pedido en esta organización.",
  ORDER_ALREADY_PAID: "Este pedido ya fue pagado completamente.",
  ORDER_NOT_PAYABLE: "Solo se puede registrar pago sobre pedidos con pago pendiente.",
  ORDER_NOT_REVIEWABLE: "Solo se pueden revisar pedidos pendientes.",
  ORDER_NOT_CANCELLABLE: "Solo se pueden cancelar pedidos pendientes sin pagos activos.",
  ORDER_HAS_ACTIVE_PAYMENTS:
    "Este pedido tiene pagos activos. Revierte los abonos antes de cancelarlo.",
  ORDER_PAYMENT_INCOMPLETE: "El pedido debe estar pagado en su totalidad antes de avanzar.",
  ORDER_STATUS_LOCKED: "Este pedido no admite cambios de estado.",
  ORDER_ALREADY_DELIVERED: "Este pedido ya se encuentra en estado final Entregado.",
  INVALID_STATUS_TRANSITION: "Transición de estado no permitida para este pedido.",
  INVALID_TARGET_STATUS: "Estado destino inválido.",
  PAYMENT_EXCEEDS_BALANCE: "El monto total supera el saldo pendiente.",
  INVALID_PAYMENT_AMOUNT: "Todos los montos deben ser mayores a cero.",
  INVALID_PAYMENT_ALLOCATIONS: "Agrega al menos un medio de pago válido.",
  DUPLICATE_PAYMENT_ACCOUNT: "No selecciones dos veces la misma cuenta.",
  ACCOUNT_NOT_FOUND: "Cuenta financiera no encontrada.",
  ACCOUNT_INACTIVE: "La cuenta financiera está inactiva.",
  ACTOR_INACTIVE: "Tu perfil administrativo está inactivo.",
  IDEMPOTENCY_KEY_REQUIRED: "Falta la clave de idempotencia. Vuelve a abrir el formulario.",
  IDEMPOTENCY_KEY_CONFLICT: "Clave utilizada en otro pedido. Vuelve a abrir el formulario.",
  IDEMPOTENCY_PAYLOAD_CONFLICT: "Los montos cambiaron respecto al intento anterior.",
  REVERSAL_REASON_REQUIRED: "Ingresa un motivo de al menos 3 caracteres.",
  PAYMENT_NOT_FOUND: "No se encontró el pago seleccionado.",
  PAYMENT_ALREADY_REVERSED: "Este pago ya fue revertido.",
  PAYMENT_FINANCIAL_MOVEMENT_NOT_FOUND:
    "No se encontró el movimiento original para revertir este pago.",
  COMPLETED_ORDER_REQUIRES_RETURN_PROCESS:
    "Pedido ya pagado completamente. Requiere proceso de devolución.",
  RESERVATION_EXPIRED: "La reserva de inventario venció.",
  INSUFFICIENT_STOCK: "Stock insuficiente para convertir la venta.",
  VOID_REASON_REQUIRED: "Ingresa un motivo de al menos 5 caracteres para anular y reembolsar.",
  ACTOR_ROLE_NOT_ALLOWED: "Solo owner y admin pueden anular ventas pagadas y reembolsar.",
  ORDER_ALREADY_CANCELLED: "Este pedido ya fue cancelado anteriormente.",
  ORDER_NOT_VOIDABLE: "Este pedido no es elegible para anulación y reembolso.",
  INVENTORY_ALREADY_RESTORED: "El inventario de este pedido ya fue repuesto anteriormente.",
  SALE_INVENTORY_MOVEMENT_NOT_FOUND: "No se encontró el movimiento de venta original del pedido.",
  FORBIDDEN: "Tu rol no tiene permisos para modificar pedidos.",
};

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `pay_${crypto.randomUUID()}`;
  }
  return `pay_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);

const formatDateTime = (iso: string | null) => {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("es-CO", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(iso));
};

function formatRemainingTime(expiresAt: string | null, status: OrderStatus): string {
  if (status !== "pending_confirmation") return "—";
  if (!expiresAt) return "Sin reserva";
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return "Reserva vencida";
  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) return `${totalMins} min`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

const EMPTY_SUMMARY: AdminOrdersSummary = {
  pendingCount: 0,
  pendingRetailCount: 0,
  pendingWholesaleCount: 0,
  reservedValue: 0,
  reservedRetailValue: 0,
  reservedWholesaleValue: 0,
  retailOrders: { count: 0, total: 0 },
  wholesaleOrders: { count: 0, total: 0 },
  paidInPeriod: { count: 0, total: 0 },
  paidRetailInPeriod: { count: 0, total: 0 },
  paidWholesaleInPeriod: { count: 0, total: 0 },
};

export default function OrdersView({
  role,
  initialSearch = "",
}: {
  role: AdminRole;
  initialSearch?: string;
}) {
  const canWrite = canManageOrders(role);
  const canVoidPaidOrder = canVoidPaidOrderRole(role);

  const [channelTab, setChannelTab] = useState<"all" | OrderChannel>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | OrderStatus>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [search, setSearch] = useState(initialSearch);

  const [orders, setOrders] = useState<AdminOrderListItem[]>([]);
  const [summary, setSummary] = useState<AdminOrdersSummary>(EMPTY_SUMMARY);
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState("");
  const inFlightRef = useRef(false);
  const hasLoadedOnceRef = useRef(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<OrderDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [notice, setNotice] = useState("");

  // Drawer navigation & UI state
  const [subview, setSubview] = useState<DrawerSubview>("summary");
  const [showAllItems, setShowAllItems] = useState(false);
  const [justCompletedPayment, setJustCompletedPayment] = useState(false);
  const [pendingTransition, setPendingTransition] = useState<OperationalTransitionAction | null>(
    null
  );
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptFeedback, setReceiptFeedback] = useState<string>("");

  // Focus restoration + drawer ref
  const triggerRef = useRef<HTMLElement | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);
  const drawerBodyRef = useRef<HTMLDivElement | null>(null);

  // Payment form state
  const [payRows, setPayRows] = useState<PaymentAllocationRow[]>([]);
  const [payNote, setPayNote] = useState("");
  const [payIdempotencyKey, setPayIdempotencyKey] = useState("");

  // Reverse payment state
  const [reversePaymentId, setReversePaymentId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  // Cancel order state
  const [cancelReason, setCancelReason] = useState("");

  // Void paid order & refund state
  const [voidReason, setVoidReason] = useState("");
  const [voidIdempotencyKey, setVoidIdempotencyKey] = useState("");
  const [lastVoidSummary, setLastVoidSummary] = useState<{
    refundedTotal: number;
    restoredUnits: number;
  } | null>(null);

  const loadOrders = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (inFlightRef.current) return;
      inFlightRef.current = true;

      if (!silent && !hasLoadedOnceRef.current) {
        setLoading(true);
      } else if (!silent) {
        setRefreshing(true);
      }
      if (!silent) {
        setListError("");
      }

      try {
        const params = new URLSearchParams();
        if (channelTab !== "all") params.set("channel", channelTab);
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (fromDate) params.set("from", fromDate);
        if (toDate) params.set("to", toDate);
        if (search.trim()) params.set("search", search.trim());

        const res = await fetch(`/api/admin/orders?${params.toString()}`, { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) {
            setListError("No pudimos cargar los pedidos en este momento.");
          }
          return;
        }

        setOrders((json.orders ?? []) as AdminOrderListItem[]);
        setSummary((json.summary ?? EMPTY_SUMMARY) as AdminOrdersSummary);
        setAccounts((json.accounts ?? []) as FinancialAccount[]);
        hasLoadedOnceRef.current = true;
        setListError("");
      } catch {
        if (!silent) {
          setListError("No pudimos conectar con el servidor de pedidos.");
        }
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [channelTab, statusFilter, fromDate, toDate, search]
  );

  const loadDetail = useCallback(async (orderId: string) => {
    setDetailLoading(true);
    setDetailError("");
    try {
      const res = await fetch(`/api/admin/orders/${orderId}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setDetailError(ACTION_ERRORS[code] ?? "No pudimos cargar el detalle del pedido.");
        return;
      }
      setDetail(json as OrderDetailResponse);
    } catch {
      setDetailError("No pudimos cargar el detalle del pedido.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    const refreshSilently = () => {
      if (document.visibilityState === "visible") {
        void loadOrders({ silent: true });
      }
    };

    const intervalId = window.setInterval(refreshSilently, 15_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadOrders({ silent: true });
      }
    };
    const onFocus = () => {
      void loadOrders({ silent: true });
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
    };
  }, [loadOrders]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const closeDrawer = useCallback(() => {
    setSelectedId(null);
    setSubview("summary");
    setShowAllItems(false);
    setJustCompletedPayment(false);
    setPendingTransition(null);
    setReceiptFeedback("");
    setDetailError("");
    setReversePaymentId(null);
    setReverseReason("");
    setCancelReason("");
    setVoidReason("");
    setVoidIdempotencyKey("");
    setLastVoidSummary(null);
    window.requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  }, []);

  // Lock background scroll & handle Escape while drawer is open
  useEffect(() => {
    if (!selectedId) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerCloseRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDrawer();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selectedId, closeDrawer]);

  // Reset scroll of drawer body on subview change
  useEffect(() => {
    if (drawerBodyRef.current) {
      drawerBodyRef.current.scrollTop = 0;
    }
  }, [subview, selectedId]);

  const openOrderDrawer = (orderId: string, triggerElement: HTMLElement) => {
    triggerRef.current = triggerElement;
    setSubview("summary");
    setShowAllItems(false);
    setJustCompletedPayment(false);
    setPendingTransition(null);
    setReceiptFeedback("");
    setDetailError("");
    setLastVoidSummary(null);
    setSelectedId(orderId);
  };

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(""), 4500);
  };

  const availableAccounts = detail && detail.accounts.length > 0 ? detail.accounts : accounts;

  const detailPaidTotal = detail ? detail.order.paidTotal ?? detail.order.paidAmount ?? 0 : 0;
  const detailBalance = detail
    ? detail.order.remainingBalance ?? Math.max(0, detail.order.total - detailPaidTotal)
    : 0;
  const validPayments = useMemo(
    () => (detail ? detail.payments.filter((p) => !p.reversed) : []),
    [detail]
  );

  const receiptEligible = detail
    ? canGenerateOrderReceipt({
        status: detail.order.status,
        remainingBalance: detailBalance,
        validPaymentsCount: validPayments.length,
      })
    : false;

  const voidEligible = detail
    ? canVoidPaidOrder &&
      isOrderEligibleForVoidAndRefund({
        status: detail.order.status,
        remainingBalance: detailBalance,
        validPaymentsCount: validPayments.length,
      })
    : false;

  const voidedAndRefunded = detail
    ? isOrderVoidedAndRefunded({
        status: detail.order.status,
        payments: detail.payments,
      })
    : false;

  const totalOrderUnits = detail
    ? detail.items.reduce((sum, item) => sum + item.quantity, 0)
    : 0;

  const receiptData = useMemo(() => {
    if (!detail || !receiptEligible) return null;
    return buildOrderReceiptData({
      order: {
        id: detail.order.id,
        orderNumber: detail.order.orderNumber,
        channel: detail.order.channel,
        status: detail.order.status,
        customerName: detail.order.customerName,
        subtotal: detail.order.subtotal,
        discount: detail.order.discount,
        shipping: detail.order.shipping,
        total: detail.order.total,
        paidTotal: detailPaidTotal,
        remainingBalance: detailBalance,
        confirmedAt: detail.order.confirmedAt,
        createdAt: detail.order.createdAt,
      },
      items: detail.items,
      payments: detail.payments,
    });
  }, [detail, receiptEligible, detailPaidTotal, detailBalance]);

  const statusWhatsAppMessage = useMemo(() => {
    if (!detail) return "";
    return buildCustomerStatusWhatsAppMessage({
      customerName: detail.order.customerName,
      orderNumber: detail.order.orderNumber,
      total: detail.order.total,
      status: detail.order.status,
    });
  }, [detail]);

  const statusWhatsAppUrl = useMemo(() => {
    if (!detail) return null;
    return buildValidatedWhatsAppUrl(detail.order.customerPhone, statusWhatsAppMessage);
  }, [detail, statusWhatsAppMessage]);

  const paymentReminderMessage = useMemo(() => {
    if (!detail) return "";
    return buildPaymentReminderWhatsAppMessage({
      customerName: detail.order.customerName,
      orderNumber: detail.order.orderNumber,
      total: detail.order.total,
      remainingBalance: detailBalance,
      paymentStatus: detail.order.paymentStatus,
    });
  }, [detail, detailBalance]);

  const paymentReminderWhatsAppUrl = useMemo(() => {
    if (!detail) return null;
    return buildValidatedWhatsAppUrl(detail.order.customerPhone, paymentReminderMessage);
  }, [detail, paymentReminderMessage]);

  const [copyMessageFeedback, setCopyMessageFeedback] = useState("");
  const copyClientMessage = async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopyMessageFeedback("Mensaje copiado para WhatsApp o Signal.");
      window.setTimeout(() => setCopyMessageFeedback(""), 3500);
    } catch {
      setCopyMessageFeedback("No pudimos copiar al portapapeles.");
      window.setTimeout(() => setCopyMessageFeedback(""), 3500);
    }
  };

  const contactWhatsAppUrl = useMemo(() => {
    if (!detail) return null;
    if (receiptEligible && statusWhatsAppUrl) return statusWhatsAppUrl;
    return buildCustomerWhatsAppUrl(
      detail.order.customerPhone,
      `Hola ${detail.order.customerName}, te escribimos de ATEM sobre tu Pedido #${detail.order.orderNumber} (${formatOrderChannelLabel(detail.order.channel)}).`
    );
  }, [detail, receiptEligible, statusWhatsAppUrl]);

  const nextOperationalAction = detail
    ? getNextOperationalAction(detail.order.status, detailBalance, validPayments.length)
    : null;

  const openPaymentSubview = () => {
    if (!detail) return;
    const defaultAccountId = availableAccounts[0]?.id ?? "";
    setDetailError("");
    setPendingTransition(null);
    setPayNote("");
    setPayIdempotencyKey(createIdempotencyKey());
    setPayRows(
      defaultAccountId
        ? [
            {
              rowKey: `row_${Date.now()}`,
              accountId: defaultAccountId,
              amount: detailBalance > 0 ? String(detailBalance) : "",
              reference: "",
            },
          ]
        : []
    );
    setSubview("register-payment");
  };

  const addPaymentRow = () => {
    if (!detail || availableAccounts.length === 0) return;
    const usedIds = new Set(payRows.map((r) => r.accountId));
    const nextAcc = availableAccounts.find((a) => !usedIds.has(a.id));
    if (!nextAcc) return;
    const currentSum = payRows.reduce(
      (sum, r) => sum + (Number(r.amount) > 0 ? Number(r.amount) : 0),
      0
    );
    const suggested = Math.max(0, detailBalance - currentSum);
    setPayRows((prev) => [
      ...prev,
      {
        rowKey: `row_${Date.now()}_${prev.length}`,
        accountId: nextAcc.id,
        amount: suggested > 0 ? String(suggested) : "",
        reference: "",
      },
    ]);
  };

  const handleReview = async () => {
    if (!detail || !canWrite || actionBusy) return;
    setActionBusy(true);
    setDetailError("");
    try {
      const res = await fetch(`/api/admin/orders/${detail.order.id}/review`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setDetailError(ACTION_ERRORS[code] ?? "No pudimos marcar el pedido como revisado.");
        return;
      }
      showNotice(`Pedido #${detail.order.orderNumber} revisado.`);
      await Promise.all([loadOrders({ silent: true }), loadDetail(detail.order.id)]);
    } catch {
      setDetailError("Error de red al marcar revisión.");
    } finally {
      setActionBusy(false);
    }
  };

  const handlePaySubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail || !canWrite || actionBusy || payRows.length === 0 || !payIdempotencyKey) return;
    setActionBusy(true);
    setDetailError("");
    try {
      const allocations = payRows.map((row) => ({
        accountId: row.accountId,
        amount: Number(row.amount),
        reference: row.reference.trim() || null,
      }));
      const res = await fetch(`/api/admin/orders/${detail.order.id}/pay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          allocations,
          note: payNote.trim() || null,
          idempotencyKey: payIdempotencyKey,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setDetailError(ACTION_ERRORS[code] ?? "No pudimos registrar el pago.");
        return;
      }
      const fullyPaid = Boolean(json.result?.fullyPaid);
      setPayRows([]);
      setPayNote("");
      setPayIdempotencyKey("");
      setSubview("summary");
      setJustCompletedPayment(fullyPaid);
      showNotice(
        fullyPaid
          ? `Pago completado · Pedido #${detail.order.orderNumber}.`
          : `Abono registrado · Saldo: ${money(Number(json.result?.remainingBalance ?? 0))}.`
      );
      await Promise.all([loadOrders({ silent: true }), loadDetail(detail.order.id)]);
    } catch {
      setDetailError("Error de red al registrar el pago.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleReverseSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail || !canWrite || !reversePaymentId || actionBusy) return;
    setActionBusy(true);
    setDetailError("");
    try {
      const res = await fetch(
        `/api/admin/orders/${detail.order.id}/payments/${reversePaymentId}/reverse`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reason: reverseReason.trim() }),
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setDetailError(ACTION_ERRORS[code] ?? "No pudimos revertir el abono.");
        return;
      }
      setReversePaymentId(null);
      setReverseReason("");
      setSubview("summary");
      showNotice(`Abono revertido · Pedido #${detail.order.orderNumber}.`);
      await Promise.all([loadOrders({ silent: true }), loadDetail(detail.order.id)]);
    } catch {
      setDetailError("Error de red al revertir el abono.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail || !canWrite || actionBusy) return;
    setActionBusy(true);
    setDetailError("");
    try {
      const res = await fetch(`/api/admin/orders/${detail.order.id}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() || null }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setDetailError(ACTION_ERRORS[code] ?? "No pudimos cancelar el pedido.");
        return;
      }
      setCancelReason("");
      setSubview("summary");
      showNotice(`Pedido #${detail.order.orderNumber} cancelado.`);
      await Promise.all([loadOrders({ silent: true }), loadDetail(detail.order.id)]);
    } catch {
      setDetailError("Error de red al cancelar el pedido.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleVoidAndRefundSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail || !canVoidPaidOrder || actionBusy || !voidIdempotencyKey) return;
    const cleanReason = voidReason.trim();
    if (cleanReason.length < 5) {
      setDetailError(ACTION_ERRORS.VOID_REASON_REQUIRED);
      return;
    }
    setActionBusy(true);
    setDetailError("");
    try {
      const res = await fetch(`/api/admin/orders/${detail.order.id}/void-and-refund`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          reason: cleanReason,
          idempotencyKey: voidIdempotencyKey,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setDetailError(ACTION_ERRORS[code] ?? "No pudimos anular la venta y reembolsar.");
        return;
      }
      const refundedTotal = Number(json.result?.refundedTotal ?? detailPaidTotal);
      const restoredUnits = Number(json.result?.restoredUnits ?? totalOrderUnits);
      setVoidReason("");
      setVoidIdempotencyKey("");
      setJustCompletedPayment(false);
      setPendingTransition(null);
      setLastVoidSummary({ refundedTotal, restoredUnits });
      setSubview("summary");
      showNotice(
        `Pedido #${detail.order.orderNumber} anulado y reembolsado (${money(refundedTotal)}).`
      );
      await Promise.all([loadOrders({ silent: true }), loadDetail(detail.order.id)]);
    } catch {
      setDetailError("Error de red al anular la venta y reembolsar.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleStatusTransition = async (action: OperationalTransitionAction) => {
    if (!detail || !canWrite || actionBusy) return;
    setActionBusy(true);
    setDetailError("");
    try {
      const res = await fetch(`/api/admin/orders/${detail.order.id}/status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: action.nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setDetailError(ACTION_ERRORS[code] ?? "No pudimos actualizar el estado del pedido.");
        return;
      }
      setPendingTransition(null);
      setJustCompletedPayment(false);
      showNotice(
        `Pedido #${detail.order.orderNumber}: ${getShortOperationalStatusLabel(action.nextStatus)}.`
      );
      await Promise.all([loadOrders({ silent: true }), loadDetail(detail.order.id)]);
    } catch {
      setDetailError("Error de red al actualizar el estado.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleDownloadReceipt = async () => {
    if (!receiptData || receiptBusy) return;
    setReceiptBusy(true);
    setReceiptFeedback("");
    try {
      await downloadReceiptPng(receiptData);
      setReceiptFeedback("Comprobante descargado. Adjunta la imagen en WhatsApp.");
    } catch {
      setDetailError("No pudimos generar el PNG del comprobante.");
    } finally {
      setReceiptBusy(false);
    }
  };

  const handleShareReceipt = async () => {
    if (!receiptData || receiptBusy) return;
    setReceiptBusy(true);
    setReceiptFeedback("");
    try {
      const result = await shareOrDownloadReceipt(receiptData, statusWhatsAppMessage);
      if (result.mode === "shared") {
        setReceiptFeedback("Comprobante compartido.");
      } else if (result.mode === "downloaded") {
        setReceiptFeedback("Comprobante descargado. Adjunta la imagen en WhatsApp.");
      }
    } catch {
      setDetailError("No pudimos compartir el comprobante.");
    } finally {
      setReceiptBusy(false);
    }
  };

  // Payment form derived validation
  const plannedTotal = payRows.reduce((sum, r) => {
    const n = Number(r.amount);
    return Number.isFinite(n) && n > 0 ? sum + n : sum;
  }, 0);
  const balanceAfter = Math.round((detailBalance - plannedTotal) * 100) / 100;
  const accountIds = payRows.map((r) => r.accountId).filter(Boolean);
  const hasDuplicateAccount = new Set(accountIds).size !== accountIds.length;
  const hasInvalidAmount = payRows.some((r) => {
    const n = Number(r.amount);
    return !Number.isFinite(n) || n <= 0;
  });
  const exceedsBalance = plannedTotal > detailBalance;
  const canSubmitPayment =
    !actionBusy &&
    availableAccounts.length > 0 &&
    payRows.length > 0 &&
    !hasDuplicateAccount &&
    !hasInvalidAmount &&
    !exceedsBalance &&
    plannedTotal > 0;

  const targetReversePayment =
    detail && reversePaymentId
      ? detail.payments.find((p) => p.id === reversePaymentId) ?? null
      : null;

  const visibleItems = detail
    ? showAllItems
      ? detail.items
      : detail.items.slice(0, 3)
    : [];

  return (
    <div className="app-page orders-page">
      <div className="page-heading">
        <div>
          <span className="kicker">Operación comercial</span>
          <h1>Pedidos</h1>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="orders-refresh-btn"
            disabled={loading || refreshing}
            onClick={() => void loadOrders()}
          >
            <RefreshCw aria-hidden="true" />
            <span>{refreshing ? "Actualizando…" : "Actualizar"}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="orders-notice" role="status">
          <CheckCircle2 aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {listError && (
        <div className="orders-error" role="alert">
          <span>{listError}</span>
        </div>
      )}

      {/* Resumen compacto por canal */}
      <section className="orders-summary-grid" aria-label="Resumen de pedidos por canal">
        <article className="orders-stat-card">
          <span>Pago pendiente</span>
          <b>{summary.pendingCount}</b>
          <small>
            Detal: {summary.pendingRetailCount} · Mayorista: {summary.pendingWholesaleCount}
          </small>
        </article>
        <article className="orders-stat-card">
          <span>Valor reservado</span>
          <b>{money(summary.reservedValue)}</b>
          <small>
            Detal: {money(summary.reservedRetailValue)} · Mayorista:{" "}
            {money(summary.reservedWholesaleValue)}
          </small>
        </article>
        <article className="orders-stat-card orders-stat-card--retail">
          <span>Detal</span>
          <b>{summary.retailOrders.count}</b>
          <small>{money(summary.retailOrders.total)}</small>
        </article>
        <article className="orders-stat-card orders-stat-card--wholesale">
          <span>Mayorista</span>
          <b>{summary.wholesaleOrders.count}</b>
          <small>{money(summary.wholesaleOrders.total)}</small>
        </article>
        <article className="orders-stat-card orders-stat-card--paid">
          <span>Pagados</span>
          <b>{money(summary.paidInPeriod.total)}</b>
          <small>
            {summary.paidInPeriod.count} pedidos · Detal: {money(summary.paidRetailInPeriod.total)}{" "}
            · Mayorista: {money(summary.paidWholesaleInPeriod.total)}
          </small>
        </article>
      </section>

      {/* Tabs de canal y filtros */}
      <section className="orders-toolbar" aria-label="Filtros de pedidos">
        <div className="orders-channel-tabs" role="tablist" aria-label="Filtrar por canal">
          {(
            [
              { id: "all", label: "Todos" },
              { id: "retail", label: "Detal" },
              { id: "wholesale", label: "Mayorista" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={channelTab === tab.id}
              className={channelTab === tab.id ? "active" : ""}
              onClick={() => setChannelTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="orders-filters">
          <label className="orders-search-wrap">
            <Search aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar #pedido, cliente o teléfono"
              aria-label="Buscar pedido por número, nombre o teléfono"
            />
          </label>

          <select
            aria-label="Filtrar por estado"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as "all" | OrderStatus)}
          >
            <option value="all">Todos los estados</option>
            <option value="pending_confirmation">Pago pendiente</option>
            <option value="confirmed">Pagado</option>
            <option value="preparing">En preparación</option>
            <option value="ready">Listo para entregar/enviar</option>
            <option value="delivered">Entregado</option>
            <option value="cancelled">Cancelado</option>
            <option value="expired">Vencido</option>
          </select>

          <div className="orders-period-group">
            <span className="orders-period-label">Periodo</span>
            <div className="orders-period-inputs">
              <input
                type="date"
                aria-label="Desde fecha"
                value={fromDate}
                onChange={(event) => setFromDate(event.target.value)}
              />
              <input
                type="date"
                aria-label="Hasta fecha"
                value={toDate}
                onChange={(event) => setToDate(event.target.value)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Listado de pedidos a ancho completo (el drawer entra como overlay derecho) */}
      <section className="orders-list-panel orders-list-full" aria-label="Listado de pedidos">
        {loading ? (
          <div className="orders-empty">Cargando pedidos…</div>
        ) : orders.length === 0 ? (
          <div className="orders-empty">
            <ShoppingBag aria-hidden="true" />
            <h2>Sin pedidos</h2>
            <p>No hay pedidos que coincidan con los filtros seleccionados.</p>
          </div>
        ) : (
          <div className="orders-cards-list">
            {orders.map((order) => {
              const isSelected = selectedId === order.id;
              const remaining =
                order.remainingBalance ?? Math.max(0, order.total - order.paidAmount);
              return (
                <button
                  key={order.id}
                  type="button"
                  className={`order-row-card ${isSelected ? "selected" : ""}`}
                  onClick={(event) => openOrderDrawer(order.id, event.currentTarget)}
                >
                  <div className="order-row-top">
                    <div className="order-row-id">
                      <b>Pedido #{order.orderNumber}</b>
                      <span className={`order-channel-badge ${order.channel}`}>
                        {formatOrderChannelLabel(order.channel)}
                      </span>
                    </div>
                    <strong className="order-row-total">{money(order.total)}</strong>
                  </div>

                  <div className="order-row-mid">
                    <span>{order.customerName}</span>
                    <small>{formatDateTime(order.createdAt)}</small>
                  </div>

                  <div className="order-row-meta">
                    <span className={`order-status-pill status-${order.status}`}>
                      {getShortOperationalStatusLabel(order.status)}
                    </span>
                    <span className={`order-pay-pill ${order.paymentStatus}`}>
                      {getFinancialStatusLabel(order.paymentStatus)}
                    </span>
                    {order.status === "pending_confirmation" && (
                      <span className="order-reserve-pill">
                        <Clock3 aria-hidden="true" />
                        {order.paymentStatus === "partially_paid"
                          ? `Saldo ${money(remaining)}`
                          : formatRemainingTime(order.reservationExpiresAt, order.status)}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Drawer lateral derecho (escritorio/tablet) / pantalla completa 100dvh (móvil) */}
      {selectedId && (
        <div
          className="order-drawer-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeDrawer();
          }}
        >
          <aside
            className="order-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={detail ? `Detalle Pedido #${detail.order.orderNumber}` : "Detalle del pedido"}
          >
            {/* Sticky Header */}
            <header className="order-drawer-head">
              <div className="order-drawer-head-top">
                <div className="order-drawer-title-group">
                  <h2>{detail ? `Pedido #${detail.order.orderNumber}` : "Cargando…"}</h2>
                  {detail && (
                    <strong className="order-drawer-total">{money(detail.order.total)}</strong>
                  )}
                </div>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  className="order-drawer-close"
                  aria-label="Cerrar detalle del pedido"
                  onClick={closeDrawer}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
              {detail && (
                <div className="order-drawer-badges">
                  <span
                    className={`order-channel-badge ${detail.order.channel}`}
                    title="Canal del pedido"
                  >
                    <Lock aria-hidden="true" />
                    {formatOrderChannelLabel(detail.order.channel)}
                  </span>
                  <span className={`order-status-pill status-${detail.order.status}`}>
                    {getOperationalStatusLabel(detail.order.status, detail.order.paymentStatus)}
                  </span>
                  {getOperationalStatusLabel(detail.order.status, detail.order.paymentStatus) !==
                    getFinancialStatusLabel(detail.order.paymentStatus) && (
                    <span className={`order-pay-pill ${detail.order.paymentStatus}`}>
                      {getFinancialStatusLabel(detail.order.paymentStatus)}
                    </span>
                  )}
                </div>
              )}
            </header>

            {/* Scrollable Body */}
            <div ref={drawerBodyRef} className="order-drawer-body">
              {detailError && (
                <div className="orders-error" role="alert">
                  {detailError}
                </div>
              )}

              {detailLoading || !detail ? (
                <div className="orders-empty">Cargando pedido…</div>
              ) : subview === "summary" ? (
                <>
                  {/* Estado visual para pedido anulado y reembolsado (invalida comprobante de pago) */}
                  {voidedAndRefunded && (
                    <section className="od-callout od-callout--voided" role="status">
                      <div className="od-callout-head">
                        <XCircle aria-hidden="true" />
                        <strong>Pedido anulado y reembolsado</strong>
                      </div>
                      <p className="od-muted-note">
                        {lastVoidSummary
                          ? `Reembolso realizado: ${money(lastVoidSummary.refundedTotal)} · Inventario repuesto: +${lastVoidSummary.restoredUnits} ${lastVoidSummary.restoredUnits === 1 ? "unidad" : "unidades"}.`
                          : "Los pagos originales fueron revertidos y el inventario fue repuesto. El comprobante de pago ya no es válido."}
                      </p>
                    </section>
                  )}

                  {/* Bloque compacto de éxito tras completar pago */}
                  {justCompletedPayment && receiptEligible && (
                    <section className="od-callout od-callout--success" role="status">
                      <div className="od-callout-head">
                        <CheckCircle2 aria-hidden="true" />
                        <strong>Pago completado</strong>
                      </div>
                      <div className="od-callout-actions">
                        <button
                          type="button"
                          className="od-chip-btn primary"
                          onClick={() => {
                            setReceiptFeedback("");
                            setSubview("receipt");
                          }}
                        >
                          <FileText aria-hidden="true" /> Generar comprobante
                        </button>
                        <button
                          type="button"
                          className="od-chip-btn"
                          disabled={receiptBusy}
                          onClick={() => void handleShareReceipt()}
                        >
                          <Share2 aria-hidden="true" /> Compartir con cliente
                        </button>
                        {canWrite && nextOperationalAction && (
                          <button
                            type="button"
                            className="od-chip-btn"
                            onClick={() => setPendingTransition(nextOperationalAction)}
                          >
                            <PackageCheck aria-hidden="true" /> {nextOperationalAction.label}
                          </button>
                        )}
                      </div>
                    </section>
                  )}

                  {/* Destacado cuando el pedido está Listo */}
                  {detail.order.status === "ready" && (
                    <section className="od-callout od-callout--ready">
                      <div className="od-callout-head">
                        <PackageCheck aria-hidden="true" />
                        <strong>Pedido listo</strong>
                      </div>
                      <div className="od-callout-actions">
                        {statusWhatsAppUrl ? (
                          <a
                            href={statusWhatsAppUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="od-chip-btn primary"
                          >
                            <MessageCircle aria-hidden="true" /> Avisar que está listo
                          </a>
                        ) : (
                          <span className="od-muted-note">Sin teléfono válido para WhatsApp</span>
                        )}
                        <button
                          type="button"
                          className="od-chip-btn"
                          onClick={() => void copyClientMessage(statusWhatsAppMessage)}
                        >
                          <Copy aria-hidden="true" /> Copiar mensaje
                        </button>
                        {receiptEligible && (
                          <button
                            type="button"
                            className="od-chip-btn"
                            onClick={() => {
                              setReceiptFeedback("");
                              setSubview("receipt");
                            }}
                          >
                            <FileText aria-hidden="true" /> Ver comprobante
                          </button>
                        )}
                      </div>
                    </section>
                  )}

                  {/* Recordatorio manual de pago para pedidos pendientes (WhatsApp + Copiar para Signal) */}
                  {detail.order.status === "pending_confirmation" && (
                    <section className="od-callout od-callout--ready">
                      <div className="od-callout-head">
                        <Clock3 aria-hidden="true" />
                        <strong>Aviso al cliente</strong>
                      </div>
                      <div className="od-callout-actions">
                        {paymentReminderWhatsAppUrl ? (
                          <a
                            href={paymentReminderWhatsAppUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="od-chip-btn primary"
                          >
                            <MessageCircle aria-hidden="true" /> Recordar pago
                          </a>
                        ) : (
                          <span className="od-muted-note">Sin teléfono válido para WhatsApp</span>
                        )}
                        <button
                          type="button"
                          className="od-chip-btn"
                          onClick={() => void copyClientMessage(paymentReminderMessage)}
                        >
                          <Copy aria-hidden="true" /> Copiar mensaje
                        </button>
                      </div>
                    </section>
                  )}

                  {copyMessageFeedback && (
                    <div className="od-feedback-row" role="status">
                      <span>{copyMessageFeedback}</span>
                    </div>
                  )}

                  {receiptFeedback && (
                    <div className="od-feedback-row" role="status">
                      <span>{receiptFeedback}</span>
                      {statusWhatsAppUrl && (
                        <a
                          href={statusWhatsAppUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="od-inline-link"
                        >
                          Abrir WhatsApp
                        </a>
                      )}
                    </div>
                  )}

                  {/* B. Cliente */}
                  <section className="od-card">
                    <div className="od-card-row">
                      <div className="od-client-meta">
                        <span className="od-label">Cliente</span>
                        <b>{detail.order.customerName}</b>
                        <small>
                          {detail.order.customerPhone || "Sin teléfono"} ·{" "}
                          {formatDateTime(detail.order.createdAt)}
                        </small>
                      </div>
                      {contactWhatsAppUrl && (
                        <a
                          href={contactWhatsAppUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="orders-contact-chip"
                          aria-label={`Contactar a ${detail.order.customerName} por WhatsApp`}
                        >
                          <MessageCircle aria-hidden="true" />
                          <span>Contactar</span>
                        </a>
                      )}
                    </div>
                  </section>

                  {/* C. Resumen de productos (máximo 3 inicialmente) */}
                  <section className="od-card">
                    <div className="od-card-head">
                      <span className="od-label">Productos ({detail.items.length})</span>
                    </div>
                    <ul className="od-items-list">
                      {visibleItems.map((item) => (
                        <li key={item.id}>
                          <div>
                            <b>{item.name}</b>
                            <small>
                              {item.quantity} × {money(item.unitPrice)}
                            </small>
                          </div>
                          <strong>{money(item.lineTotal)}</strong>
                        </li>
                      ))}
                    </ul>
                    {detail.items.length > 3 && (
                      <button
                        type="button"
                        className="od-expand-btn"
                        onClick={() => setShowAllItems((prev) => !prev)}
                      >
                        {showAllItems
                          ? "Ver menos"
                          : `Ver todos (${detail.items.length})`}
                      </button>
                    )}
                  </section>

                  {/* D. Resumen financiero */}
                  <section className="od-card od-financial">
                    <div>
                      <span>Subtotal</span>
                      <b>{money(detail.order.subtotal)}</b>
                    </div>
                    {detail.order.discount > 0 && (
                      <div>
                        <span>Descuento</span>
                        <b>-{money(detail.order.discount)}</b>
                      </div>
                    )}
                    <div>
                      <span>Envío</span>
                      <b>{detail.order.shipping > 0 ? money(detail.order.shipping) : "Gratis"}</b>
                    </div>
                    <div className="od-financial-total">
                      <span>Total</span>
                      <strong>{money(detail.order.total)}</strong>
                    </div>
                    <div>
                      <span>Pagado</span>
                      <b className="is-ok-text">{money(detailPaidTotal)}</b>
                    </div>
                    <div className="od-financial-balance">
                      <span>Saldo</span>
                      <strong className={detailBalance > 0 ? "is-due" : "is-clear"}>
                        {money(detailBalance)}
                      </strong>
                    </div>
                  </section>

                  {/* E. Progreso del pedido (Stepper compacto) */}
                  <section className="od-card" aria-label="Progreso del pedido">
                    <span className="od-label">Progreso</span>
                    <ol className="od-stepper">
                      {getOrderProgressSteps(detail.order.status).map((step) => (
                        <li key={step.key} className={`od-step is-${step.state}`}>
                          <span className="od-step-dot" aria-hidden="true">
                            {step.state === "completed" && <Check />}
                          </span>
                          <span className="od-step-label">{step.label}</span>
                        </li>
                      ))}
                    </ol>
                  </section>

                  {/* Acciones secundarias compactas */}
                  <section className="od-secondary-links" aria-label="Accesos rápidos">
                    {receiptEligible && (
                      <button
                        type="button"
                        className="od-link-btn"
                        onClick={() => {
                          setReceiptFeedback("");
                          setSubview("receipt");
                        }}
                      >
                        <FileText aria-hidden="true" />
                        <span>Comprobante</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="od-link-btn"
                      onClick={() => setSubview("payment-history")}
                    >
                      <History aria-hidden="true" />
                      <span>Historial ({detail.payments.length})</span>
                    </button>
                    {canWrite &&
                      detail.order.status === "pending_confirmation" &&
                      !detail.order.reviewedAt && (
                        <button
                          type="button"
                          className="od-link-btn"
                          disabled={actionBusy}
                          onClick={() => void handleReview()}
                        >
                          <ClipboardCheck aria-hidden="true" />
                          <span>Revisar</span>
                        </button>
                      )}
                  </section>

                  {/* Acción destructiva discreta al final */}
                  {canWrite &&
                    detail.order.status === "pending_confirmation" &&
                    validPayments.length === 0 && (
                      <div className="od-destructive-zone">
                        <button
                          type="button"
                          className="od-danger-link"
                          disabled={actionBusy}
                          onClick={() => {
                            setDetailError("");
                            setCancelReason("");
                            setSubview("cancel-order");
                          }}
                        >
                          <XCircle aria-hidden="true" />
                          <span>Cancelar pedido</span>
                        </button>
                      </div>
                    )}

                  {voidEligible && (
                    <div className="od-destructive-zone">
                      <button
                        type="button"
                        className="od-danger-link"
                        disabled={actionBusy}
                        onClick={() => {
                          setDetailError("");
                          setVoidReason("");
                          setPendingTransition(null);
                          setVoidIdempotencyKey(`void_${createIdempotencyKey()}`);
                          setSubview("void-and-refund");
                        }}
                      >
                        <RotateCcw aria-hidden="true" />
                        <span>Anular venta y reembolsar</span>
                      </button>
                    </div>
                  )}
                </>
              ) : subview === "register-payment" ? (
                /* SUBVISTA: Registrar pago o abono */
                <form
                  id="order-payment-form"
                  className="od-subview"
                  onSubmit={(e) => void handlePaySubmit(e)}
                >
                  <button
                    type="button"
                    className="od-back-btn"
                    onClick={() => {
                      setDetailError("");
                      setSubview("summary");
                    }}
                  >
                    <ArrowLeft aria-hidden="true" /> Volver al pedido
                  </button>

                  <h3 className="od-subview-title">Registrar pago o abono</h3>

                  <div className="od-mini-financial">
                    <div>
                      <span>Total</span>
                      <b>{money(detail.order.total)}</b>
                    </div>
                    <div>
                      <span>Pagado</span>
                      <b>{money(detailPaidTotal)}</b>
                    </div>
                    <div>
                      <span>Saldo</span>
                      <b className="is-due">{money(detailBalance)}</b>
                    </div>
                  </div>

                  <div className="orders-alloc-list">
                    {payRows.map((row, idx) => (
                      <div key={row.rowKey} className="orders-alloc-row">
                        <label>
                          <span>Cuenta #{idx + 1}</span>
                          <select
                            value={row.accountId}
                            onChange={(e) =>
                              setPayRows((prev) =>
                                prev.map((r) =>
                                  r.rowKey === row.rowKey ? { ...r, accountId: e.target.value } : r
                                )
                              )
                            }
                            required
                          >
                            {availableAccounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          <span>Monto (COP)</span>
                          <input
                            type="number"
                            min={1}
                            step="any"
                            inputMode="decimal"
                            value={row.amount}
                            onChange={(e) =>
                              setPayRows((prev) =>
                                prev.map((r) =>
                                  r.rowKey === row.rowKey ? { ...r, amount: e.target.value } : r
                                )
                              )
                            }
                            placeholder="Ej. 50000"
                            required
                          />
                        </label>
                        <label>
                          <span>Referencia (opcional)</span>
                          <input
                            type="text"
                            maxLength={120}
                            value={row.reference}
                            onChange={(e) =>
                              setPayRows((prev) =>
                                prev.map((r) =>
                                  r.rowKey === row.rowKey ? { ...r, reference: e.target.value } : r
                                )
                              )
                            }
                            placeholder="Comprobante"
                          />
                        </label>
                        {payRows.length > 1 && (
                          <button
                            type="button"
                            className="orders-alloc-remove"
                            aria-label="Quitar cuenta"
                            onClick={() =>
                              setPayRows((prev) => prev.filter((r) => r.rowKey !== row.rowKey))
                            }
                          >
                            <Trash2 aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {payRows.length < Math.min(10, availableAccounts.length) && (
                    <button
                      type="button"
                      className="od-link-btn"
                      onClick={addPaymentRow}
                    >
                      <Plus aria-hidden="true" /> Dividir con otra cuenta
                    </button>
                  )}

                  <label className="od-field">
                    <span>Nota (opcional)</span>
                    <input
                      type="text"
                      maxLength={300}
                      value={payNote}
                      onChange={(e) => setPayNote(e.target.value)}
                      placeholder="Observación del pago"
                    />
                  </label>

                  <div className="orders-pay-preview">
                    <div>
                      <span>Total a registrar</span>
                      <b className={exceedsBalance ? "is-error" : ""}>{money(plannedTotal)}</b>
                    </div>
                    <div>
                      <span>Saldo resultante</span>
                      <b>{money(Math.max(0, balanceAfter))}</b>
                    </div>
                  </div>

                  {hasDuplicateAccount && (
                    <p className="orders-form-warn">No repitas la misma cuenta financiera.</p>
                  )}
                  {exceedsBalance && (
                    <p className="orders-form-warn">
                      El monto supera el saldo pendiente ({money(detailBalance)}).
                    </p>
                  )}
                </form>
              ) : subview === "payment-history" ? (
                /* SUBVISTA: Historial de pagos y actividad */
                <div className="od-subview">
                  <button
                    type="button"
                    className="od-back-btn"
                    onClick={() => {
                      setDetailError("");
                      setSubview("summary");
                    }}
                  >
                    <ArrowLeft aria-hidden="true" /> Volver al pedido
                  </button>

                  <h3 className="od-subview-title">Historial de pagos</h3>

                  {detail.payments.length === 0 ? (
                    <p className="od-muted-note">Sin pagos registrados.</p>
                  ) : (
                    <ul className="od-history-list">
                      {detail.payments.map((pay) => (
                        <li
                          key={pay.id}
                          className={`od-history-item ${pay.reversed ? "payment-row-reversed" : ""}`}
                        >
                          <div className="payment-row-head">
                            <div>
                              <b>{money(pay.amount)}</b>
                              <span className="sup-payment-acc">· {pay.accountName}</span>
                              {pay.reversed && (
                                <span className="payment-reversed-pill">Revertido</span>
                              )}
                            </div>
                            {canWrite &&
                              !pay.reversed &&
                              detail.order.status === "pending_confirmation" && (
                                <button
                                  type="button"
                                  className="payment-reverse-trigger"
                                  onClick={() => {
                                    setReversePaymentId(pay.id);
                                    setReverseReason("");
                                    setDetailError("");
                                    setSubview("reverse-payment");
                                  }}
                                >
                                  <RotateCcw aria-hidden="true" /> Revertir
                                </button>
                              )}
                          </div>
                          <small>
                            {formatDateTime(pay.paidAt)}
                            {pay.reference ? ` · Ref. ${pay.reference}` : ""}
                          </small>
                          {pay.note && <small>{pay.note}</small>}
                          {pay.reversed && pay.reversalReason && (
                            <small className="payment-reversed-note">
                              Motivo: {pay.reversalReason}
                            </small>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {detail.history.length > 0 && (
                    <>
                      <h4 className="od-subview-subtitle">Actividad</h4>
                      <ul className="od-audit-list">
                        {detail.history.map((entry) => (
                          <li key={entry.id}>
                            <span>{HISTORY_LABELS[entry.action] ?? entry.action}</span>
                            <small>{formatDateTime(entry.createdAt)}</small>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              ) : subview === "reverse-payment" && targetReversePayment ? (
                /* SUBVISTA: Revertir abono */
                <form
                  id="order-reverse-form"
                  className="od-subview"
                  onSubmit={(e) => void handleReverseSubmit(e)}
                >
                  <button
                    type="button"
                    className="od-back-btn"
                    onClick={() => {
                      setDetailError("");
                      setSubview("payment-history");
                    }}
                  >
                    <ArrowLeft aria-hidden="true" /> Volver al historial
                  </button>

                  <h3 className="od-subview-title">Revertir abono</h3>

                  <div className="od-card">
                    <b>
                      {money(targetReversePayment.amount)} · {targetReversePayment.accountName}
                    </b>
                    <small>{formatDateTime(targetReversePayment.paidAt)}</small>
                  </div>

                  <label className="od-field">
                    <span>Motivo de la reversión *</span>
                    <input
                      type="text"
                      minLength={3}
                      maxLength={300}
                      value={reverseReason}
                      onChange={(e) => setReverseReason(e.target.value)}
                      placeholder="Ej. Comprobante duplicado"
                      required
                    />
                  </label>
                </form>
              ) : subview === "cancel-order" ? (
                /* SUBVISTA: Cancelar pedido */
                <form
                  id="order-cancel-form"
                  className="od-subview"
                  onSubmit={(e) => void handleCancelSubmit(e)}
                >
                  <button
                    type="button"
                    className="od-back-btn"
                    onClick={() => {
                      setDetailError("");
                      setSubview("summary");
                    }}
                  >
                    <ArrowLeft aria-hidden="true" /> Volver al pedido
                  </button>

                  <h3 className="od-subview-title">Cancelar Pedido #{detail.order.orderNumber}</h3>
                  <p className="od-muted-note">
                    El pedido quedará en estado Cancelado y su reserva de inventario será liberada.
                  </p>

                  <label className="od-field">
                    <span>Motivo (opcional)</span>
                    <input
                      type="text"
                      maxLength={300}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Ej. Cliente desistió de la compra"
                    />
                  </label>
                </form>
              ) : subview === "void-and-refund" ? (
                /* SUBVISTA: Anular venta y reembolsar (solo lectura en montos/cuentas) */
                <form
                  key="form-void-and-refund"
                  id="order-void-refund-form"
                  className="od-subview"
                  onSubmit={(e) => void handleVoidAndRefundSubmit(e)}
                >
                  <button
                    type="button"
                    className="od-back-btn"
                    onClick={() => {
                      setDetailError("");
                      setSubview("summary");
                    }}
                  >
                    <ArrowLeft aria-hidden="true" /> Volver al pedido
                  </button>

                  <h3 className="od-subview-title">
                    Anular venta y reembolsar · Pedido #{detail.order.orderNumber}
                  </h3>
                  <p className="od-muted-note">
                    Se devolverá el dinero registrado y las unidades regresarán al inventario.
                  </p>

                  <div className="od-card">
                    <div className="od-card-row">
                      <span className="od-label">Total a reembolsar</span>
                      <strong className="is-danger-text">{money(detailPaidTotal)}</strong>
                    </div>
                    <ul className="od-items-list">
                      {validPayments.map((pay) => (
                        <li key={pay.id}>
                          <div>
                            <b>{pay.accountName}</b>
                            {pay.reference && <small>Ref. {pay.reference}</small>}
                          </div>
                          <strong>{money(pay.amount)}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="od-card">
                    <div className="od-card-row">
                      <span className="od-label">Inventario a reponer</span>
                      <strong>
                        +{totalOrderUnits} {totalOrderUnits === 1 ? "unidad" : "unidades"}
                      </strong>
                    </div>
                    <ul className="od-items-list">
                      {detail.items.map((item) => (
                        <li key={item.id}>
                          <div>
                            <b>{item.name}</b>
                            <small>{item.sku}</small>
                          </div>
                          <strong>+{item.quantity}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <label className="od-field">
                    <span>Motivo de la anulación * (mínimo 5 caracteres)</span>
                    <input
                      type="text"
                      minLength={5}
                      maxLength={300}
                      value={voidReason}
                      onChange={(e) => setVoidReason(e.target.value)}
                      placeholder="Ej. Pedido anulado por error de registro o devolución previa a entrega"
                      required
                    />
                  </label>
                </form>
              ) : subview === "receipt" && receiptData ? (
                /* SUBVISTA: Comprobante visual ATEM */
                <div className="od-subview">
                  <button
                    type="button"
                    className="od-back-btn"
                    onClick={() => {
                      setReceiptFeedback("");
                      setSubview("summary");
                    }}
                  >
                    <ArrowLeft aria-hidden="true" /> Volver al pedido
                  </button>

                  {/* Vista previa del recibo (4:5 estilo marfil / negro cálido / dorado ATEM) */}
                  <article className="atem-receipt-preview" aria-label="Comprobante de pago ATEM">
                    <div className="atem-receipt-bar" aria-hidden="true" />
                    <header className="atem-receipt-head">
                      <div className="atem-receipt-brand">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src="/brand/atem-emblem-transparent.png"
                          alt="Emblema ATEM"
                          width={42}
                          height={42}
                        />
                        <div>
                          <span className="atem-receipt-kicker">ATEM Oro Laminado</span>
                          <h3>Comprobante de pago</h3>
                        </div>
                      </div>
                      <span className="atem-receipt-status">{receiptData.statusLabel}</span>
                    </header>

                    <div className="atem-receipt-meta">
                      <div>
                        <span>Pedido</span>
                        <b>#{receiptData.orderNumber}</b>
                      </div>
                      <div>
                        <span>Fecha</span>
                        <b>{formatDateTime(receiptData.issuedAt)}</b>
                      </div>
                      <div>
                        <span>Cliente</span>
                        <b>{receiptData.customerName}</b>
                      </div>
                      <div>
                        <span>Canal</span>
                        <b>{receiptData.channelLabel}</b>
                      </div>
                    </div>

                    <div className="atem-receipt-items">
                      <div className="atem-receipt-items-head">
                        <span>Productos</span>
                        <span>Total</span>
                      </div>
                      <ul>
                        {receiptData.items.map((item, idx) => (
                          <li key={`${item.name}-${idx}`}>
                            <div>
                              <b>{item.name}</b>
                              <small>
                                {item.quantity} × {formatCopAmount(item.unitPrice)}
                              </small>
                            </div>
                            <strong>{formatCopAmount(item.lineTotal)}</strong>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="atem-receipt-totals">
                      <div>
                        <span>Subtotal</span>
                        <b>{formatCopAmount(receiptData.subtotal)}</b>
                      </div>
                      {receiptData.discount > 0 && (
                        <div>
                          <span>Descuento</span>
                          <b>-{formatCopAmount(receiptData.discount)}</b>
                        </div>
                      )}
                      <div>
                        <span>Envío</span>
                        <b>
                          {receiptData.shipping > 0 ? formatCopAmount(receiptData.shipping) : "Gratis"}
                        </b>
                      </div>
                      <div className="is-total">
                        <span>Total</span>
                        <strong>{formatCopAmount(receiptData.total)}</strong>
                      </div>
                      <div>
                        <span>Total pagado</span>
                        <b className="is-ok-text">{formatCopAmount(receiptData.paidTotal)}</b>
                      </div>
                      <div>
                        <span>Saldo</span>
                        <b className="is-ok-text">{formatCopAmount(0)}</b>
                      </div>
                    </div>

                    <div className="atem-receipt-methods">
                      <span className="atem-receipt-kicker">Métodos de pago</span>
                      <ul>
                        {receiptData.paymentMethods.map((pm, idx) => (
                          <li key={`${pm.accountName}-${idx}`}>
                            <span>
                              {pm.accountName}
                              {pm.reference ? ` · Ref. ${pm.reference}` : ""}
                            </span>
                            <b>{formatCopAmount(pm.amount)}</b>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <footer className="atem-receipt-foot">
                      <strong>{receiptData.closingNote}</strong>
                      <span className="atem-receipt-code">Código: {receiptData.verificationCode}</span>
                      <small>{receiptData.footerNote}</small>
                    </footer>
                  </article>

                  {receiptFeedback && (
                    <div className="od-feedback-row" role="status">
                      <span>{receiptFeedback}</span>
                      {statusWhatsAppUrl && (
                        <a
                          href={statusWhatsAppUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="od-inline-link"
                        >
                          Abrir WhatsApp
                        </a>
                      )}
                    </div>
                  )}

                  {!statusWhatsAppUrl && (
                    <p className="od-muted-note">
                      El cliente no tiene un teléfono válido para abrir WhatsApp.
                    </p>
                  )}
                </div>
              ) : null}
            </div>

            {/* Sticky Footer */}
            {detail && !detailLoading && (
              <footer className="order-drawer-foot">
                {subview === "summary" && pendingTransition ? (
                  <div className="od-confirm-box" role="alertdialog" aria-label={pendingTransition.confirmTitle}>
                    <div>
                      <strong>{pendingTransition.confirmTitle}</strong>
                      <small>{pendingTransition.confirmBody}</small>
                    </div>
                    <div className="od-confirm-actions">
                      <button
                        type="button"
                        className="od-btn secondary"
                        disabled={actionBusy}
                        onClick={() => setPendingTransition(null)}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        className="od-btn primary"
                        disabled={actionBusy}
                        onClick={() => void handleStatusTransition(pendingTransition)}
                      >
                        {actionBusy ? "Actualizando…" : "Confirmar"}
                      </button>
                    </div>
                  </div>
                ) : subview === "summary" ? (
                  canWrite && detail.order.status === "pending_confirmation" ? (
                    <button
                      key="footer-open-payment"
                      type="button"
                      className="od-btn primary full"
                      disabled={actionBusy || detailBalance <= 0}
                      onClick={(event) => {
                        event.preventDefault();
                        openPaymentSubview();
                      }}
                    >
                      <CreditCard aria-hidden="true" />
                      <span>Registrar pago o abono</span>
                    </button>
                  ) : canWrite && nextOperationalAction ? (
                    <button
                      key="footer-next-transition"
                      type="button"
                      className="od-btn primary full"
                      disabled={actionBusy}
                      onClick={() => setPendingTransition(nextOperationalAction)}
                    >
                      <PackageCheck aria-hidden="true" />
                      <span>{nextOperationalAction.label}</span>
                    </button>
                  ) : detail.order.status === "delivered" && receiptEligible ? (
                    <button
                      key="footer-delivered-receipt"
                      type="button"
                      className="od-btn secondary full"
                      onClick={() => {
                        setReceiptFeedback("");
                        setSubview("receipt");
                      }}
                    >
                      <FileText aria-hidden="true" />
                      <span>Ver comprobante</span>
                    </button>
                  ) : (
                    <div key="footer-status" className="od-foot-status">
                      {getOperationalStatusLabel(detail.order.status, detail.order.paymentStatus)}
                    </div>
                  )
                ) : subview === "register-payment" ? (
                  <button
                    key="footer-submit-payment"
                    type="submit"
                    form="order-payment-form"
                    className="od-btn primary full"
                    disabled={!canSubmitPayment}
                  >
                    <CheckCircle2 aria-hidden="true" />
                    <span>
                      {actionBusy
                        ? "Registrando…"
                        : balanceAfter === 0 && plannedTotal > 0
                          ? "Confirmar pago completo"
                          : "Guardar abono"}
                    </span>
                  </button>
                ) : subview === "reverse-payment" ? (
                  <button
                    key="footer-submit-reverse"
                    type="submit"
                    form="order-reverse-form"
                    className="od-btn danger full"
                    disabled={actionBusy || reverseReason.trim().length < 3}
                  >
                    {actionBusy ? "Revirtiendo…" : "Confirmar reversión"}
                  </button>
                ) : subview === "cancel-order" ? (
                  <button
                    key="footer-submit-cancel"
                    type="submit"
                    form="order-cancel-form"
                    className="od-btn danger full"
                    disabled={actionBusy}
                  >
                    {actionBusy ? "Cancelando…" : "Confirmar cancelación"}
                  </button>
                ) : subview === "void-and-refund" ? (
                  <button
                    key="footer-submit-void-refund"
                    type="submit"
                    form="order-void-refund-form"
                    className="od-btn danger full"
                    disabled={actionBusy || voidReason.trim().length < 5}
                  >
                    {actionBusy ? "Anulando y reembolsando…" : "Confirmar anulación y reembolso"}
                  </button>
                ) : subview === "receipt" && receiptData ? (
                  <div key="footer-receipt-actions" className="od-foot-split">
                    <button
                      type="button"
                      className="od-btn primary"
                      disabled={receiptBusy}
                      onClick={() => void handleShareReceipt()}
                    >
                      <Share2 aria-hidden="true" />
                      <span>{receiptBusy ? "Generando…" : "Compartir comprobante"}</span>
                    </button>
                    <button
                      type="button"
                      className="od-btn secondary"
                      disabled={receiptBusy}
                      onClick={() => void handleDownloadReceipt()}
                    >
                      <Download aria-hidden="true" />
                      <span>Descargar comprobante</span>
                    </button>
                  </div>
                ) : null}
              </footer>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
