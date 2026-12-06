"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock3,
  CreditCard,
  Edit3,
  FileSpreadsheet,
  Package,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  User,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import {
  canManageSuppliers,
  roundCurrency,
  type SupplierObligationItem,
  type SupplierRole,
  type SupplierStatus,
  type SupplierSummaryItem,
  type SuppliersKpiSummary,
} from "@/lib/suppliers/domain";
import ReceiveInvoiceModal from "./ReceiveInvoiceModal";

interface FinancialAccountOption {
  id: string;
  name: string;
  accountType: string;
  active: boolean;
}

interface PaymentAllocationDraft {
  id: string;
  accountId: string;
  amount: string;
  reference: string;
}

const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(Number.isFinite(value) ? value : 0);

const formatDate = (iso: string | null) => {
  if (!iso) return "Sin fecha";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Sin fecha";
  return new Intl.DateTimeFormat("es-CO", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(ms));
};

const formatDateTime = (iso: string | null) => {
  if (!iso) return "Sin fecha";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Sin fecha";
  return new Intl.DateTimeFormat("es-CO", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
};

const todayInputValue = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const createIdempotencyKey = () =>
  `suppay_${typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`}`;

const createRowId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `row_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const ERROR_MESSAGES: Record<string, string> = {
  SUPPLIER_NAME_REQUIRED: "El nombre del proveedor debe tener al menos 2 caracteres.",
  SUPPLIER_NAME_DUPLICATE: "Ya existe un proveedor con ese nombre en tu organización.",
  INVALID_CREDIT_LIMIT: "El cupo de crédito debe ser un número mayor o igual a 0.",
  INVALID_PAYMENT_TERMS: "El plazo de pago debe estar entre 0 y 365 días.",
  SUPPLIER_NOT_FOUND: "No encontramos el proveedor seleccionado.",
  SUPPLIER_INACTIVE: "El proveedor está inactivo. Actívalo antes de crear obligaciones.",
  INVALID_OBLIGATION_TOTAL: "El monto de la obligación debe ser mayor a $0.",
  INVALID_PURCHASED_AT: "La fecha de compra no es válida.",
  INVALID_DUE_AT: "La fecha de vencimiento no es válida.",
  OBLIGATION_NOT_FOUND: "No encontramos la obligación seleccionada.",
  OBLIGATION_NOT_PAYABLE: "Esta obligación no admite pagos en su estado actual.",
  OBLIGATION_ALREADY_PAID: "Esta obligación ya se encuentra pagada en su totalidad.",
  PAYMENT_EXCEEDS_BALANCE: "La suma de los abonos supera el saldo pendiente de la obligación.",
  DUPLICATE_PAYMENT_ACCOUNT: "No repitas la misma cuenta financiera en un pago dividido.",
  INVALID_PAYMENT_AMOUNT: "Cada monto debe ser un número positivo válido.",
  INVALID_ACCOUNT_ID: "Selecciona una cuenta financiera válida.",
  ACCOUNT_NOT_FOUND: "La cuenta financiera seleccionada no existe.",
  ACCOUNT_INACTIVE: "La cuenta financiera seleccionada está inactiva.",
  IDEMPOTENCY_KEY_REQUIRED: "Falta la clave de idempotencia del pago.",
  IDEMPOTENCY_KEY_CONFLICT: "Esta clave de pago ya fue usada en otra obligación.",
  IDEMPOTENCY_PAYLOAD_CONFLICT: "Ya existe una operación con esta clave y otros montos.",
  REVERSAL_REASON_REQUIRED: "Debes indicar un motivo de reversión (mínimo 3 caracteres).",
  PAYMENT_ALREADY_REVERSED: "Este pago ya fue revertido anteriormente.",
  OBLIGATION_HAS_ACTIVE_PAYMENTS:
    "No se puede cancelar una obligación con pagos activos. Revierte primero los pagos.",
  PURCHASE_HAS_RECEIVED_INVENTORY:
    "Esta factura ya ingresó existencias y lotes al inventario. No puede cancelarse silenciosamente.",
  OBLIGATION_NOT_CANCELLABLE: "Esta obligación no puede cancelarse en su estado actual.",
  FORBIDDEN: "Tu rol no tiene permisos para realizar esta acción.",
};

function friendlyError(code: string | undefined, fallback: string): string {
  if (!code) return fallback;
  return ERROR_MESSAGES[code] ?? fallback;
}

function supplierStatusTone(status: SupplierStatus): string {
  switch (status) {
    case "Vencido":
      return "is-danger";
    case "Próximo a vencer":
      return "is-warn";
    case "Pagado":
      return "is-ok";
    default:
      return "is-neutral";
  }
}

function obligationStatusTone(label: SupplierObligationItem["statusLabel"]): string {
  switch (label) {
    case "Vencida":
      return "is-danger";
    case "Próxima a vencer":
    case "Abono parcial":
      return "is-warn";
    case "Pagada":
      return "is-ok";
    case "Cancelada":
      return "is-muted";
    default:
      return "is-neutral";
  }
}

type FilterTab = "all" | "debt" | "overdue" | "inactive";

export default function SuppliersView({ role }: { role: SupplierRole }) {
  const canWrite = canManageSuppliers(role);

  const [suppliers, setSuppliers] = useState<SupplierSummaryItem[]>([]);
  const [kpis, setKpis] = useState<SuppliersKpiSummary>({
    totalDebt: 0,
    activeSuppliers: 0,
    totalSuppliers: 0,
    overdueObligationsCount: 0,
    paidInPeriod: 0,
    periodDays: 30,
    nextDuePayment: null,
  });
  const [accounts, setAccounts] = useState<FinancialAccountOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  // Supplier modal (create / edit)
  const [supplierModalMode, setSupplierModalMode] = useState<"create" | "edit" | null>(null);
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [supName, setSupName] = useState("");
  const [supContact, setSupContact] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supCreditLimit, setSupCreditLimit] = useState("0");
  const [supTermsDays, setSupTermsDays] = useState("0");
  const [supActive, setSupActive] = useState(true);
  const [supSaving, setSupSaving] = useState(false);
  const [supFormError, setSupFormError] = useState<string | null>(null);

  // Obligation modal
  const [obligationModalOpen, setObligationModalOpen] = useState(false);
  const [oblTotal, setOblTotal] = useState("");
  const [oblPurchasedAt, setOblPurchasedAt] = useState(todayInputValue);
  const [oblDueAt, setOblDueAt] = useState("");
  const [oblNote, setOblNote] = useState("");
  const [oblSaving, setOblSaving] = useState(false);
  const [oblFormError, setOblFormError] = useState<string | null>(null);

  // Payment inline form (per obligation)
  const [payingObligationId, setPayingObligationId] = useState<string | null>(null);
  const [allocations, setAllocations] = useState<PaymentAllocationDraft[]>([]);
  const [payNote, setPayNote] = useState("");
  const [payDate, setPayDate] = useState(todayInputValue);
  const [payIdempotencyKey, setPayIdempotencyKey] = useState<string>("");
  const [paySaving, setPaySaving] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  // Reverse payment inline form
  const [reversingKey, setReversingKey] = useState<{
    purchaseId: string;
    paymentId: string;
  } | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseSaving, setReverseSaving] = useState(false);
  const [reverseError, setReverseError] = useState<string | null>(null);

  // Cancel obligation inline form
  const [cancellingObligationId, setCancellingObligationId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelSaving, setCancelSaving] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [expandedItemsOblId, setExpandedItemsOblId] = useState<string | null>(null);

  const loadData = useCallback(async (preferredId?: string | null) => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch("/api/admin/suppliers", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setLoadError(
          friendlyError(data.error, "No pudimos cargar los proveedores desde Supabase.")
        );
        return;
      }
      const nextSuppliers = (data.suppliers ?? []) as SupplierSummaryItem[];
      setSuppliers(nextSuppliers);
      if (data.kpis) setKpis(data.kpis as SuppliersKpiSummary);
      setAccounts((data.accounts ?? []) as FinancialAccountOption[]);

      setSelectedId((current) => {
        const target = preferredId !== undefined ? preferredId : current;
        if (target && nextSuppliers.some((s) => s.id === target)) return target;
        return nextSuppliers[0]?.id ?? null;
      });
    } catch {
      setLoadError("Error de conexión al consultar los proveedores.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredSuppliers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (filterTab === "debt" && s.totalDebt <= 0) return false;
      if (filterTab === "overdue" && s.overdueObligationsCount <= 0) return false;
      if (filterTab === "inactive" && s.active) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.contactName?.toLowerCase().includes(q) ?? false) ||
        (s.phone?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [suppliers, searchQuery, filterTab]);

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === selectedId) ?? null,
    [suppliers, selectedId]
  );

  // Open Create Supplier modal with completely empty fields and credit = 0
  const openCreateSupplier = () => {
    setSupplierModalMode("create");
    setEditingSupplierId(null);
    setSupName("");
    setSupContact("");
    setSupPhone("");
    setSupCreditLimit("0");
    setSupTermsDays("0");
    setSupActive(true);
    setSupFormError(null);
  };

  const openEditSupplier = (supplier: SupplierSummaryItem) => {
    setSupplierModalMode("edit");
    setEditingSupplierId(supplier.id);
    setSupName(supplier.name);
    setSupContact(supplier.contactName ?? "");
    setSupPhone(supplier.phone ?? "");
    setSupCreditLimit(String(supplier.creditLimit));
    setSupTermsDays(String(supplier.paymentTermsDays));
    setSupActive(supplier.active);
    setSupFormError(null);
  };

  const submitSupplier = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite || supSaving) return;

    const cleanName = supName.trim();
    if (cleanName.length < 2) {
      setSupFormError("Ingresa un nombre de proveedor de al menos 2 caracteres.");
      return;
    }

    const creditNum = supCreditLimit.trim() === "" ? 0 : Number(supCreditLimit);
    if (!Number.isFinite(creditNum) || creditNum < 0) {
      setSupFormError("El cupo de crédito debe ser mayor o igual a 0.");
      return;
    }

    const termsNum = supTermsDays.trim() === "" ? 0 : Number(supTermsDays);
    if (!Number.isFinite(termsNum) || !Number.isInteger(termsNum) || termsNum < 0 || termsNum > 365) {
      setSupFormError("El plazo de pago debe ser un entero entre 0 y 365 días.");
      return;
    }

    setSupSaving(true);
    setSupFormError(null);
    try {
      const isEdit = supplierModalMode === "edit" && editingSupplierId;
      const endpoint = isEdit ? `/api/admin/suppliers/${editingSupplierId}` : "/api/admin/suppliers";
      const method = isEdit ? "PATCH" : "POST";

      const response = await fetch(endpoint, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: cleanName,
          contactName: supContact.trim() || null,
          phone: supPhone.trim() || null,
          creditLimit: creditNum,
          paymentTermsDays: termsNum,
          active: supActive,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setSupFormError(friendlyError(data.error, "No pudimos guardar el proveedor."));
        return;
      }

      const savedId = (data.supplier?.id as string | undefined) ?? editingSupplierId ?? null;
      setSupplierModalMode(null);
      setBanner({
        tone: "ok",
        text: isEdit ? "Proveedor actualizado correctamente." : "Proveedor creado correctamente.",
      });
      await loadData(savedId);
      if (savedId) setMobileShowDetail(true);
    } catch {
      setSupFormError("Error de red al guardar el proveedor.");
    } finally {
      setSupSaving(false);
    }
  };

  const openNewObligation = () => {
    if (!selectedSupplier || !selectedSupplier.active) return;
    setOblTotal("");
    setOblPurchasedAt(todayInputValue());
    setOblDueAt("");
    setOblNote("");
    setOblFormError(null);
    setObligationModalOpen(true);
  };

  const submitObligation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite || !selectedSupplier || oblSaving) return;

    const totalNum = Number(oblTotal);
    if (!Number.isFinite(totalNum) || totalNum <= 0) {
      setOblFormError("Ingresa un monto total mayor a $0.");
      return;
    }

    setOblSaving(true);
    setOblFormError(null);
    try {
      const purchasedIso = oblPurchasedAt
        ? new Date(`${oblPurchasedAt}T12:00:00`).toISOString()
        : undefined;
      const dueIso = oblDueAt ? new Date(`${oblDueAt}T23:59:59`).toISOString() : null;

      const response = await fetch(`/api/admin/suppliers/${selectedSupplier.id}/obligations`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          total: totalNum,
          purchasedAt: purchasedIso,
          dueAt: dueIso,
          note: oblNote.trim() || null,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setOblFormError(friendlyError(data.error, "No pudimos registrar la obligación."));
        return;
      }

      setObligationModalOpen(false);
      setBanner({ tone: "ok", text: "Obligación registrada correctamente." });
      await loadData(selectedSupplier.id);
    } catch {
      setOblFormError("Error de red al registrar la obligación.");
    } finally {
      setOblSaving(false);
    }
  };

  const openPaymentForm = (obligation: SupplierObligationItem) => {
    setPayingObligationId(obligation.id);
    setCancellingObligationId(null);
    setReversingKey(null);
    setPayError(null);
    setPayNote("");
    setPayDate(todayInputValue());
    setPayIdempotencyKey(createIdempotencyKey());
    setAllocations([
      {
        id: createRowId(),
        accountId: accounts[0]?.id ?? "",
        amount: String(obligation.remainingBalance),
        reference: "",
      },
    ]);
  };

  const closePaymentForm = () => {
    setPayingObligationId(null);
    setAllocations([]);
    setPayError(null);
    setPayIdempotencyKey("");
  };

  const addAllocationRow = () => {
    if (allocations.length >= Math.min(10, Math.max(1, accounts.length))) return;
    const usedIds = new Set(allocations.map((a) => a.accountId));
    const nextAcc = accounts.find((acc) => !usedIds.has(acc.id)) ?? accounts[0];
    setAllocations((prev) => [
      ...prev,
      {
        id: createRowId(),
        accountId: nextAcc?.id ?? "",
        amount: "",
        reference: "",
      },
    ]);
  };

  const updateAllocationRow = (
    rowId: string,
    field: keyof Omit<PaymentAllocationDraft, "id">,
    value: string
  ) => {
    setAllocations((prev) => prev.map((row) => (row.id === rowId ? { ...row, [field]: value } : row)));
  };

  const removeAllocationRow = (rowId: string) => {
    setAllocations((prev) => (prev.length <= 1 ? prev : prev.filter((row) => row.id !== rowId)));
  };

  const submitPayment = async (event: React.FormEvent, obligation: SupplierObligationItem) => {
    event.preventDefault();
    if (!canWrite || paySaving) return;

    const seenAccounts = new Set<string>();
    const payloadAllocations: Array<{ accountId: string; amount: number; reference: string | null }> =
      [];
    let totalToPay = 0;

    for (const row of allocations) {
      if (!row.accountId) {
        setPayError("Selecciona una cuenta financiera en cada medio de pago.");
        return;
      }
      if (seenAccounts.has(row.accountId)) {
        setPayError("No repitas la misma cuenta financiera en un pago dividido.");
        return;
      }
      seenAccounts.add(row.accountId);

      const amount = Number(row.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        setPayError("Cada abono debe tener un monto mayor a $0.");
        return;
      }
      const rounded = roundCurrency(amount);
      payloadAllocations.push({
        accountId: row.accountId,
        amount: rounded,
        reference: row.reference.trim() || null,
      });
      totalToPay = roundCurrency(totalToPay + rounded);
    }

    if (totalToPay > obligation.remainingBalance) {
      setPayError(
        `El total ingresado (${money(totalToPay)}) supera el saldo pendiente (${money(obligation.remainingBalance)}).`
      );
      return;
    }

    setPaySaving(true);
    setPayError(null);
    try {
      const paidIso = payDate ? new Date(`${payDate}T12:00:00`).toISOString() : undefined;
      const response = await fetch(`/api/admin/purchases/${obligation.id}/pay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          allocations: payloadAllocations,
          paidAt: paidIso,
          note: payNote.trim() || null,
          idempotencyKey: payIdempotencyKey || createIdempotencyKey(),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setPayError(friendlyError(data.error, "No pudimos registrar el pago al proveedor."));
        return;
      }

      const fullyPaid = Boolean(data.result?.fullyPaid);
      closePaymentForm();
      setBanner({
        tone: "ok",
        text: fullyPaid
          ? "Pago registrado y obligación saldada en su totalidad."
          : "Abono registrado correctamente.",
      });
      await loadData(selectedSupplier?.id ?? null);
    } catch {
      setPayError("Error de red al registrar el pago.");
    } finally {
      setPaySaving(false);
    }
  };

  const submitReversePayment = async (
    event: React.FormEvent,
    purchaseId: string,
    paymentId: string
  ) => {
    event.preventDefault();
    if (!canWrite || reverseSaving) return;

    const cleanReason = reverseReason.trim();
    if (cleanReason.length < 3) {
      setReverseError("Escribe un motivo de reversión de al menos 3 caracteres.");
      return;
    }

    setReverseSaving(true);
    setReverseError(null);
    try {
      const response = await fetch(
        `/api/admin/purchases/${purchaseId}/payments/${paymentId}/reverse`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reason: cleanReason }),
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setReverseError(friendlyError(data.error, "No pudimos revertir el abono."));
        return;
      }

      setReversingKey(null);
      setReverseReason("");
      setBanner({ tone: "ok", text: "Abono revertido con contra-movimiento registrado." });
      await loadData(selectedSupplier?.id ?? null);
    } catch {
      setReverseError("Error de red al revertir el abono.");
    } finally {
      setReverseSaving(false);
    }
  };

  const submitCancelObligation = async (event: React.FormEvent, purchaseId: string) => {
    event.preventDefault();
    if (!canWrite || cancelSaving) return;

    setCancelSaving(true);
    setCancelError(null);
    try {
      const response = await fetch(`/api/admin/purchases/${purchaseId}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() || null }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setCancelError(friendlyError(data.error, "No pudimos cancelar la obligación."));
        return;
      }

      setCancellingObligationId(null);
      setCancelReason("");
      setBanner({ tone: "ok", text: "Obligación cancelada correctamente." });
      await loadData(selectedSupplier?.id ?? null);
    } catch {
      setCancelError("Error de red al cancelar la obligación.");
    } finally {
      setCancelSaving(false);
    }
  };

  const payDraftTotal = useMemo(
    () =>
      roundCurrency(
        allocations.reduce((sum, row) => {
          const val = Number(row.amount);
          return Number.isFinite(val) && val > 0 ? sum + val : sum;
        }, 0)
      ),
    [allocations]
  );

  return (
    <div className="app-page sup-page">
      <header className="sup-header">
        <div>
          <span className="kicker">Cuentas por pagar</span>
          <h1>Proveedores</h1>
          <p>Control real de obligaciones, saldos pendientes, abonos parciales y pagos divididos.</p>
        </div>
        <div className="sup-header-actions">
          <button
            type="button"
            className="admin-provisional-btn secondary"
            onClick={() => void loadData(selectedId)}
            disabled={loading}
          >
            <RefreshCw className={loading ? "spin" : ""} /> Actualizar
          </button>
          {canWrite ? (
            <>
              <button
                type="button"
                className="admin-provisional-btn secondary"
                onClick={() => setReceiveModalOpen(true)}
                disabled={!suppliers.some((s) => s.active)}
              >
                <FileSpreadsheet /> Registrar factura
              </button>
              <button
                type="button"
                className="admin-provisional-btn primary"
                onClick={openCreateSupplier}
              >
                <Plus /> Nuevo proveedor
              </button>
            </>
          ) : (
            <span className="sup-readonly-pill">Solo lectura</span>
          )}
        </div>
      </header>

      {banner && (
        <div className={`sup-banner ${banner.tone === "ok" ? "is-ok" : "is-error"}`} role="status">
          <span>{banner.text}</span>
          <button
            type="button"
            className="sup-banner-close"
            onClick={() => setBanner(null)}
            aria-label="Cerrar aviso"
          >
            <X />
          </button>
        </div>
      )}

      {/* KPIs reales */}
      <section className="sup-kpis" aria-label="Resumen de cuentas por pagar">
        <article className="admin-provisional-kpi primary">
          <span>Deuda total</span>
          <b>{money(kpis.totalDebt)}</b>
          <small>Saldo vigente en obligaciones</small>
        </article>
        <article className="admin-provisional-kpi">
          <span>Proveedores activos</span>
          <b>{kpis.activeSuppliers}</b>
          <small>
            {kpis.totalSuppliers === 0
              ? "Sin proveedores registrados"
              : `de ${kpis.totalSuppliers} registrados`}
          </small>
        </article>
        <article className="admin-provisional-kpi">
          <span>Próximo pago</span>
          {kpis.nextDuePayment ? (
            <>
              <b className={kpis.nextDuePayment.isOverdue ? "is-danger-text" : ""}>
                {money(kpis.nextDuePayment.remainingBalance)}
              </b>
              <small>
                <CalendarClock aria-hidden="true" />
                {kpis.nextDuePayment.supplierName} · {formatDate(kpis.nextDuePayment.dueAt)}
              </small>
            </>
          ) : (
            <>
              <b className="text-value">Sin pagos programados</b>
              <small>
                <Clock3 aria-hidden="true" /> Sin vencimientos pendientes
              </small>
            </>
          )}
        </article>
        <article className="admin-provisional-kpi">
          <span>Obligaciones vencidas</span>
          <b className={kpis.overdueObligationsCount > 0 ? "is-danger-text" : ""}>
            {kpis.overdueObligationsCount}
          </b>
          <small>
            <AlertTriangle aria-hidden="true" />
            {kpis.overdueObligationsCount === 0 ? "Sin mora acumulada" : "Requieren atención"}
          </small>
        </article>
        <article className="admin-provisional-kpi">
          <span>Pagado ({kpis.periodDays} días)</span>
          <b>{money(kpis.paidInPeriod)}</b>
          <small>
            <Wallet aria-hidden="true" /> Abonos válidos en el periodo
          </small>
        </article>
      </section>

      {loadError ? (
        <section className="admin-provisional-empty" role="alert">
          <div className="admin-provisional-icon" aria-hidden="true">
            <AlertTriangle />
          </div>
          <h2>No pudimos cargar los proveedores</h2>
          <p>{loadError}</p>
          <div className="admin-provisional-actions">
            <button
              type="button"
              className="admin-provisional-btn primary"
              onClick={() => void loadData(selectedId)}
            >
              <RefreshCw /> Reintentar
            </button>
          </div>
        </section>
      ) : loading && suppliers.length === 0 ? (
        <section className="admin-provisional-empty">
          <p>Cargando proveedores y cuentas por pagar…</p>
        </section>
      ) : suppliers.length === 0 ? (
        <section className="admin-provisional-empty" aria-label="Estado vacío de proveedores">
          <div className="admin-provisional-icon" aria-hidden="true">
            <Building2 />
          </div>
          <h2>Aún no tienes proveedores registrados.</h2>
          <p>
            Crea tu primer proveedor para registrar compras a crédito, controlar vencimientos y
            abonar desde tus cuentas financieras.
          </p>
          {canWrite && (
            <div className="admin-provisional-actions">
              <button
                type="button"
                className="admin-provisional-btn primary"
                onClick={openCreateSupplier}
              >
                <Plus /> Nuevo proveedor
              </button>
            </div>
          )}
        </section>
      ) : (
        <section
          className={`sup-master-detail ${mobileShowDetail ? "mobile-detail-open" : ""}`}
          aria-label="Directorio y detalle de proveedores"
        >
          {/* Master list */}
          <aside className="sup-list-pane">
            <div className="sup-list-controls">
              <label className="sup-search-box">
                <Search aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar por nombre, contacto o teléfono…"
                  aria-label="Buscar proveedor"
                />
              </label>
              <div className="sup-filter-pills" role="tablist" aria-label="Filtrar proveedores">
                {(
                  [
                    ["all", "Todos"],
                    ["debt", "Con deuda"],
                    ["overdue", "Vencidos"],
                    ["inactive", "Inactivos"],
                  ] as Array<[FilterTab, string]>
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={filterTab === tab}
                    className={`sup-filter-pill ${filterTab === tab ? "active" : ""}`}
                    onClick={() => setFilterTab(tab)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredSuppliers.length === 0 ? (
              <div className="sup-list-empty">
                <p>No hay proveedores que coincidan con el filtro actual.</p>
              </div>
            ) : (
              <ul className="sup-list">
                {filteredSuppliers.map((sup) => {
                  const isSelected = sup.id === selectedId;
                  return (
                    <li key={sup.id}>
                      <button
                        type="button"
                        className={`sup-list-item ${isSelected ? "selected" : ""} ${!sup.active ? "inactive" : ""}`}
                        onClick={() => {
                          setSelectedId(sup.id);
                          setMobileShowDetail(true);
                          closePaymentForm();
                          setReversingKey(null);
                          setCancellingObligationId(null);
                        }}
                      >
                        <div className="sup-list-item-top">
                          <strong>{sup.name}</strong>
                          <span className={`sup-status-badge ${supplierStatusTone(sup.status)}`}>
                            {sup.status}
                          </span>
                        </div>
                        <div className="sup-list-item-meta">
                          <span>{sup.contactName || "Sin contacto"}</span>
                          {!sup.active && <span className="sup-inactive-tag">Inactivo</span>}
                        </div>
                        <div className="sup-list-item-bottom">
                          <span>
                            {sup.openObligationsCount}{" "}
                            {sup.openObligationsCount === 1 ? "pendiente" : "pendientes"}
                          </span>
                          <b>{money(sup.totalDebt)}</b>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          {/* Detail pane */}
          <div className="sup-detail-pane">
            {!selectedSupplier ? (
              <div className="sup-detail-placeholder">
                <Building2 aria-hidden="true" />
                <p>Selecciona un proveedor para ver sus obligaciones y pagos.</p>
              </div>
            ) : (
              <div className="sup-detail-card">
                <div className="sup-mobile-back-row">
                  <button
                    type="button"
                    className="sup-back-btn"
                    onClick={() => setMobileShowDetail(false)}
                  >
                    <ArrowLeft /> Volver a proveedores
                  </button>
                </div>

                <header className="sup-detail-header">
                  <div>
                    <div className="sup-detail-title-row">
                      <h2>{selectedSupplier.name}</h2>
                      <span
                        className={`sup-status-badge ${supplierStatusTone(selectedSupplier.status)}`}
                      >
                        {selectedSupplier.status}
                      </span>
                      {!selectedSupplier.active && (
                        <span className="sup-inactive-tag">Inactivo</span>
                      )}
                    </div>
                    <div className="sup-detail-contact">
                      {selectedSupplier.contactName && (
                        <span>
                          <User aria-hidden="true" /> {selectedSupplier.contactName}
                        </span>
                      )}
                      {selectedSupplier.phone && (
                        <span>
                          <Phone aria-hidden="true" /> {selectedSupplier.phone}
                        </span>
                      )}
                      <span>
                        <Clock3 aria-hidden="true" />{" "}
                        {selectedSupplier.paymentTermsDays > 0
                          ? `Plazo: ${selectedSupplier.paymentTermsDays} días`
                          : "Pago de contado / sin plazo fijo"}
                      </span>
                    </div>
                  </div>
                  {canWrite && (
                    <div className="sup-detail-actions">
                      <button
                        type="button"
                        className="admin-provisional-btn secondary"
                        onClick={() => openEditSupplier(selectedSupplier)}
                      >
                        <Edit3 /> Editar
                      </button>
                      <button
                        type="button"
                        className="admin-provisional-btn secondary"
                        onClick={() => setReceiveModalOpen(true)}
                        disabled={!selectedSupplier.active}
                        title={
                          selectedSupplier.active
                            ? "Recibir factura de compra con productos y lotes"
                            : "Activa el proveedor para registrar facturas"
                        }
                      >
                        <FileSpreadsheet /> Recibir mercancía
                      </button>
                      <button
                        type="button"
                        className="admin-provisional-btn primary"
                        onClick={openNewObligation}
                        disabled={!selectedSupplier.active}
                        title={
                          selectedSupplier.active
                            ? "Registrar nueva compra u obligación"
                            : "Activa el proveedor para crear obligaciones"
                        }
                      >
                        <Plus /> Nueva obligación
                      </button>
                    </div>
                  )}
                </header>

                <section className="sup-detail-metrics" aria-label="Resumen del proveedor">
                  <div>
                    <span>Deuda actual</span>
                    <b className={selectedSupplier.totalDebt > 0 ? "is-danger-text" : ""}>
                      {money(selectedSupplier.totalDebt)}
                    </b>
                  </div>
                  <div>
                    <span>Total pagado</span>
                    <b className="is-ok-text">{money(selectedSupplier.totalPaid)}</b>
                  </div>
                  <div>
                    <span>Cupo de crédito</span>
                    <b>{money(selectedSupplier.creditLimit)}</b>
                  </div>
                  <div>
                    <span>Cupo disponible</span>
                    <b>{money(selectedSupplier.availableCredit)}</b>
                  </div>
                </section>

                <section className="sup-obligations-section">
                  <div className="sup-section-head">
                    <h3>Cuentas por pagar ({selectedSupplier.obligations.length})</h3>
                  </div>

                  {selectedSupplier.obligations.length === 0 ? (
                    <div className="sup-empty-inline">
                      <CreditCard aria-hidden="true" />
                      <h4>Este proveedor todavía no tiene cuentas por pagar.</h4>
                      <p>
                        Registra una obligación o compra a crédito para llevar control de abonos y
                        vencimientos.
                      </p>
                      {canWrite && selectedSupplier.active && (
                        <button
                          type="button"
                          className="admin-provisional-btn primary"
                          onClick={openNewObligation}
                        >
                          <Plus /> Nueva obligación
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="sup-obligations-list">
                      {selectedSupplier.obligations.map((obl) => {
                        const isPaying = payingObligationId === obl.id;
                        const isCancelling = cancellingObligationId === obl.id;
                        const estimatedRemaining = Math.max(
                          0,
                          roundCurrency(obl.remainingBalance - payDraftTotal)
                        );
                        const exceedsBalance = payDraftTotal > obl.remainingBalance;

                        return (
                          <article
                            key={obl.id}
                            className={`sup-obl-card ${obl.status === "cancelled" ? "is-cancelled" : ""}`}
                          >
                            <div className="sup-obl-head">
                              <div>
                                <span
                                  className={`sup-status-badge ${obligationStatusTone(obl.statusLabel)}`}
                                >
                                  {obl.statusLabel}
                                </span>
                                {obl.invoiceNumber && (
                                  <span className="sup-invoice-pill">
                                    Factura {obl.invoiceNumber}
                                  </span>
                                )}
                                <span className="sup-obl-dates">
                                  {obl.invoiceDate
                                    ? `Fecha: ${formatDate(obl.invoiceDate)}`
                                    : `Compra: ${formatDate(obl.purchasedAt)}`}
                                  {obl.dueAt ? ` · Vence: ${formatDate(obl.dueAt)}` : ""}
                                  {obl.hasReceivedInventory
                                    ? ` · ${obl.itemsCount} ref. / ${obl.totalUnitsReceived} und.`
                                    : ""}
                                </span>
                              </div>
                              <div className="sup-obl-amounts">
                                <span>
                                  Total: <b>{money(obl.total)}</b>
                                </span>
                                <span>
                                  Pagado: <b className="is-ok-text">{money(obl.paidTotal)}</b>
                                </span>
                                <span>
                                  Saldo:{" "}
                                  <b className={obl.remainingBalance > 0 ? "is-danger-text" : ""}>
                                    {money(obl.remainingBalance)}
                                  </b>
                                </span>
                              </div>
                            </div>

                            {obl.note && <p className="sup-obl-note">{obl.note}</p>}
                            {obl.hasReceivedInventory && obl.items.length > 0 && (
                              <div className="sup-obl-items-box">
                                <button
                                  type="button"
                                  className="sup-action-btn secondary"
                                  onClick={() =>
                                    setExpandedItemsOblId(
                                      expandedItemsOblId === obl.id ? null : obl.id
                                    )
                                  }
                                >
                                  <Package />{" "}
                                  {expandedItemsOblId === obl.id
                                    ? "Ocultar productos recibidos"
                                    : `Ver productos recibidos (${obl.items.length})`}
                                </button>
                                {expandedItemsOblId === obl.id && (
                                  <div className="sup-table-wrap">
                                    <table className="sup-preview-table">
                                      <thead>
                                        <tr>
                                          <th>SKU / Producto</th>
                                          <th>Cantidad</th>
                                          <th>Costo unit.</th>
                                          <th>Total línea</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {obl.items.map((item) => (
                                          <tr key={item.id}>
                                            <td>
                                              <strong>{item.sku}</strong>
                                              <small>{item.name}</small>
                                            </td>
                                            <td>{item.quantity} und.</td>
                                            <td>{money(item.unitCost)}</td>
                                            <td>
                                              <b>{money(item.lineTotal)}</b>
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            )}
                            {obl.status === "cancelled" && (
                              <p className="sup-obl-cancel-info">
                                Cancelada el {formatDateTime(obl.cancelledAt)}
                                {obl.cancelReason ? ` · Motivo: ${obl.cancelReason}` : ""}
                              </p>
                            )}

                            {canWrite && (obl.canPay || obl.canCancel) && (
                              <div className="sup-obl-actions">
                                {obl.canPay && (
                                  <button
                                    type="button"
                                    className="sup-action-btn primary"
                                    onClick={() =>
                                      isPaying ? closePaymentForm() : openPaymentForm(obl)
                                    }
                                    disabled={accounts.length === 0}
                                    title={
                                      accounts.length === 0
                                        ? "No hay cuentas financieras activas"
                                        : undefined
                                    }
                                  >
                                    <Wallet />{" "}
                                    {isPaying ? "Cerrar formulario" : "Registrar abono o pago"}
                                  </button>
                                )}
                                {obl.canCancel && (
                                  <button
                                    type="button"
                                    className="sup-action-btn danger"
                                    onClick={() => {
                                      setCancellingObligationId(isCancelling ? null : obl.id);
                                      setCancelReason("");
                                      setCancelError(null);
                                      closePaymentForm();
                                    }}
                                  >
                                    <XCircle /> Cancelar obligación
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Inline split/partial/full payment form */}
                            {isPaying && canWrite && (
                              <form
                                className="sup-inline-form"
                                onSubmit={(e) => void submitPayment(e, obl)}
                              >
                                <div className="orders-pay-form-head">
                                  <h4>Registrar pago o abono</h4>
                                  <span className="orders-pay-balance-pill">
                                    Saldo pendiente: <b>{money(obl.remainingBalance)}</b>
                                  </span>
                                </div>

                                <div className="orders-alloc-list">
                                  {allocations.map((row, idx) => (
                                    <div key={row.id} className="orders-alloc-row">
                                      <label>
                                        <span>Cuenta financiera #{idx + 1}</span>
                                        <select
                                          value={row.accountId}
                                          onChange={(e) =>
                                            updateAllocationRow(row.id, "accountId", e.target.value)
                                          }
                                          required
                                        >
                                          <option value="">Selecciona una cuenta</option>
                                          {accounts.map((acc) => (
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
                                          min="1"
                                          step="any"
                                          inputMode="decimal"
                                          value={row.amount}
                                          onChange={(e) =>
                                            updateAllocationRow(row.id, "amount", e.target.value)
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
                                            updateAllocationRow(row.id, "reference", e.target.value)
                                          }
                                          placeholder="Ej. Comprobante transferencia"
                                        />
                                      </label>
                                      {allocations.length > 1 && (
                                        <button
                                          type="button"
                                          className="orders-alloc-remove"
                                          onClick={() => removeAllocationRow(row.id)}
                                          aria-label="Quitar medio de pago"
                                        >
                                          <Trash2 />
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>

                                {allocations.length < Math.min(10, accounts.length) && (
                                  <button
                                    type="button"
                                    className="sup-action-btn secondary orders-add-split-btn"
                                    onClick={addAllocationRow}
                                  >
                                    <Plus /> Agregar otro medio de pago
                                  </button>
                                )}

                                <div className="sup-inline-grid-2">
                                  <label>
                                    <span>Fecha del pago</span>
                                    <input
                                      type="date"
                                      value={payDate}
                                      onChange={(e) => setPayDate(e.target.value)}
                                    />
                                  </label>
                                  <label>
                                    <span>Nota general (opcional)</span>
                                    <input
                                      type="text"
                                      maxLength={500}
                                      value={payNote}
                                      onChange={(e) => setPayNote(e.target.value)}
                                      placeholder="Ej. Abono factura #102"
                                    />
                                  </label>
                                </div>

                                <div className="orders-pay-preview">
                                  <div>
                                    <span>Total a registrar</span>
                                    <b className={exceedsBalance ? "is-error" : ""}>
                                      {money(payDraftTotal)}
                                    </b>
                                  </div>
                                  <div>
                                    <span>Saldo restante estimado</span>
                                    <b>{money(estimatedRemaining)}</b>
                                  </div>
                                </div>

                                {exceedsBalance && (
                                  <p className="orders-form-warn">
                                    La suma supera el saldo pendiente de {money(obl.remainingBalance)}.
                                  </p>
                                )}
                                {payError && <p className="orders-form-warn">{payError}</p>}

                                <div className="sup-inline-form-actions">
                                  <button
                                    type="button"
                                    className="sup-action-btn secondary"
                                    onClick={closePaymentForm}
                                    disabled={paySaving}
                                  >
                                    Cancelar
                                  </button>
                                  <button
                                    type="submit"
                                    className="sup-action-btn primary"
                                    disabled={paySaving || exceedsBalance || payDraftTotal <= 0}
                                  >
                                    <CheckCircle2 />
                                    {paySaving
                                      ? "Registrando…"
                                      : estimatedRemaining === 0 && payDraftTotal > 0
                                        ? "Confirmar pago completo"
                                        : "Guardar abono"}
                                  </button>
                                </div>
                              </form>
                            )}

                            {/* Inline cancel obligation form */}
                            {isCancelling && canWrite && (
                              <form
                                className="sup-inline-form"
                                onSubmit={(e) => void submitCancelObligation(e, obl.id)}
                              >
                                <h4>Cancelar obligación</h4>
                                <p className="sup-helper-text">
                                  La obligación quedará marcada como cancelada sin eliminar su
                                  registro histórico.
                                </p>
                                <label>
                                  <span>Motivo (opcional)</span>
                                  <input
                                    type="text"
                                    maxLength={300}
                                    value={cancelReason}
                                    onChange={(e) => setCancelReason(e.target.value)}
                                    placeholder="Ej. Registro duplicado o compra anulada"
                                  />
                                </label>
                                {cancelError && <p className="orders-form-warn">{cancelError}</p>}
                                <div className="sup-inline-form-actions">
                                  <button
                                    type="button"
                                    className="sup-action-btn secondary"
                                    onClick={() => setCancellingObligationId(null)}
                                    disabled={cancelSaving}
                                  >
                                    Volver
                                  </button>
                                  <button
                                    type="submit"
                                    className="sup-action-btn danger"
                                    disabled={cancelSaving}
                                  >
                                    {cancelSaving ? "Cancelando…" : "Confirmar cancelación"}
                                  </button>
                                </div>
                              </form>
                            )}

                            {/* Payment history */}
                            <div className="sup-payments-history">
                              <h5>Historial de abonos ({obl.payments.length})</h5>
                              {obl.payments.length === 0 ? (
                                <p className="sup-payments-empty">Aún no hay abonos registrados.</p>
                              ) : (
                                <ul className="sup-payments-list">
                                  {obl.payments.map((pay) => {
                                    const isReversingThis =
                                      reversingKey?.purchaseId === obl.id &&
                                      reversingKey?.paymentId === pay.id;

                                    return (
                                      <li
                                        key={pay.id}
                                        className={`sup-payment-row ${pay.reversed ? "payment-row-reversed" : ""}`}
                                      >
                                        <div className="payment-row-head">
                                          <div>
                                            <b>{money(pay.amount)}</b>
                                            <span className="sup-payment-acc">
                                              · {pay.accountName}
                                            </span>
                                            {pay.reversed && (
                                              <span className="payment-reversed-pill">
                                                Revertido
                                              </span>
                                            )}
                                          </div>
                                          <div className="sup-payment-right">
                                            <small>{formatDateTime(pay.paidAt)}</small>
                                            {canWrite &&
                                              !pay.reversed &&
                                              obl.status === "received" && (
                                                <button
                                                  type="button"
                                                  className="payment-reverse-trigger"
                                                  onClick={() => {
                                                    setReversingKey(
                                                      isReversingThis
                                                        ? null
                                                        : { purchaseId: obl.id, paymentId: pay.id }
                                                    );
                                                    setReverseReason("");
                                                    setReverseError(null);
                                                  }}
                                                >
                                                  <RotateCcw /> Revertir
                                                </button>
                                              )}
                                          </div>
                                        </div>

                                        {(pay.reference || pay.note) && (
                                          <div className="sup-payment-meta">
                                            {pay.reference && <span>Ref: {pay.reference}</span>}
                                            {pay.note && <span>{pay.note}</span>}
                                          </div>
                                        )}

                                        {pay.reversed && (
                                          <p className="sup-payment-meta payment-reversed-note">
                                            Revertido el {formatDateTime(pay.reversedAt)}
                                            {pay.reversalReason ? ` · ${pay.reversalReason}` : ""}
                                          </p>
                                        )}

                                        {isReversingThis && canWrite && (
                                          <form
                                            className="orders-reverse-form"
                                            onSubmit={(e) =>
                                              void submitReversePayment(e, obl.id, pay.id)
                                            }
                                          >
                                            <label>
                                              <span>Motivo de la reversión (obligatorio)</span>
                                              <input
                                                type="text"
                                                minLength={3}
                                                maxLength={300}
                                                value={reverseReason}
                                                onChange={(e) => setReverseReason(e.target.value)}
                                                placeholder="Ej. Monto digitado incorrectamente"
                                                required
                                              />
                                            </label>
                                            {reverseError && (
                                              <p className="orders-form-warn">{reverseError}</p>
                                            )}
                                            <div className="sup-inline-form-actions">
                                              <button
                                                type="button"
                                                className="sup-action-btn secondary"
                                                onClick={() => setReversingKey(null)}
                                                disabled={reverseSaving}
                                              >
                                                Cancelar
                                              </button>
                                              <button
                                                type="submit"
                                                className="sup-action-btn danger"
                                                disabled={reverseSaving}
                                              >
                                                {reverseSaving
                                                  ? "Revirtiendo…"
                                                  : "Confirmar reversión"}
                                              </button>
                                            </div>
                                          </form>
                                        )}
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Modal: Crear / Editar proveedor */}
      {supplierModalMode && (
        <div
          className="sup-modal-overlay"
          onMouseDown={() => setSupplierModalMode(null)}
        >
          <div
            className="sup-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sup-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="sup-modal-head">
              <h2 id="sup-modal-title">
                {supplierModalMode === "create" ? "Nuevo proveedor" : "Editar proveedor"}
              </h2>
              <button
                type="button"
                className="sup-modal-close"
                onClick={() => setSupplierModalMode(null)}
                aria-label="Cerrar"
              >
                <X />
              </button>
            </header>
            <form className="sup-modal-form" onSubmit={(e) => void submitSupplier(e)}>
              <label>
                <span>Nombre del proveedor *</span>
                <input
                  type="text"
                  minLength={2}
                  maxLength={140}
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  placeholder="Ej. Taller Oro Medellín"
                  required
                />
              </label>
              <div className="sup-inline-grid-2">
                <label>
                  <span>Contacto (opcional)</span>
                  <input
                    type="text"
                    maxLength={140}
                    value={supContact}
                    onChange={(e) => setSupContact(e.target.value)}
                    placeholder="Ej. Carlos Gómez"
                  />
                </label>
                <label>
                  <span>Teléfono (opcional)</span>
                  <input
                    type="tel"
                    maxLength={40}
                    value={supPhone}
                    onChange={(e) => setSupPhone(e.target.value)}
                    placeholder="Ej. 300 123 4567"
                  />
                </label>
              </div>
              <div className="sup-inline-grid-2">
                <label>
                  <span>Cupo de crédito (COP)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={supCreditLimit}
                    onChange={(e) => setSupCreditLimit(e.target.value)}
                  />
                </label>
                <label>
                  <span>Plazo de pago (días)</span>
                  <input
                    type="number"
                    min="0"
                    max="365"
                    step="1"
                    inputMode="numeric"
                    value={supTermsDays}
                    onChange={(e) => setSupTermsDays(e.target.value)}
                  />
                </label>
              </div>
              {supplierModalMode === "edit" && (
                <label className="sup-checkbox-row">
                  <input
                    type="checkbox"
                    checked={supActive}
                    onChange={(e) => setSupActive(e.target.checked)}
                  />
                  <span>Proveedor activo (puede recibir nuevas obligaciones)</span>
                </label>
              )}
              {supFormError && <p className="orders-form-warn">{supFormError}</p>}
              <div className="sup-modal-actions">
                <button
                  type="button"
                  className="admin-provisional-btn secondary"
                  onClick={() => setSupplierModalMode(null)}
                  disabled={supSaving}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="admin-provisional-btn primary"
                  disabled={supSaving}
                >
                  {supSaving
                    ? "Guardando…"
                    : supplierModalMode === "create"
                      ? "Crear proveedor"
                      : "Guardar cambios"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Nueva obligación */}
      {obligationModalOpen && selectedSupplier && (
        <div
          className="sup-modal-overlay"
          onMouseDown={() => setObligationModalOpen(false)}
        >
          <div
            className="sup-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="obl-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="sup-modal-head">
              <h2 id="obl-modal-title">Nueva obligación · {selectedSupplier.name}</h2>
              <button
                type="button"
                className="sup-modal-close"
                onClick={() => setObligationModalOpen(false)}
                aria-label="Cerrar"
              >
                <X />
              </button>
            </header>
            <form className="sup-modal-form" onSubmit={(e) => void submitObligation(e)}>
              <label>
                <span>Monto total de la obligación (COP) *</span>
                <input
                  type="number"
                  min="1"
                  step="any"
                  inputMode="decimal"
                  value={oblTotal}
                  onChange={(e) => setOblTotal(e.target.value)}
                  placeholder="Ej. 350000"
                  required
                />
              </label>
              <div className="sup-inline-grid-2">
                <label>
                  <span>Fecha de compra</span>
                  <input
                    type="date"
                    value={oblPurchasedAt}
                    onChange={(e) => setOblPurchasedAt(e.target.value)}
                  />
                </label>
                <label>
                  <span>Fecha de vencimiento (opcional)</span>
                  <input
                    type="date"
                    value={oblDueAt}
                    onChange={(e) => setOblDueAt(e.target.value)}
                  />
                </label>
              </div>
              {selectedSupplier.paymentTermsDays > 0 && !oblDueAt && (
                <p className="sup-helper-text">
                  Si dejas el vencimiento vacío, se calculará automáticamente a{" "}
                  <b>{selectedSupplier.paymentTermsDays} días</b> desde la fecha de compra.
                </p>
              )}
              <label>
                <span>Nota o referencia de factura (opcional)</span>
                <input
                  type="text"
                  maxLength={500}
                  value={oblNote}
                  onChange={(e) => setOblNote(e.target.value)}
                  placeholder="Ej. Factura FV-402 · Lote cadenas"
                />
              </label>
              <p className="sup-helper-text">
                Esta operación registra únicamente la cuenta por pagar; no modifica el inventario
                físico.
              </p>
              {oblFormError && <p className="orders-form-warn">{oblFormError}</p>}
              <div className="sup-modal-actions">
                <button
                  type="button"
                  className="admin-provisional-btn secondary"
                  onClick={() => setObligationModalOpen(false)}
                  disabled={oblSaving}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="admin-provisional-btn primary"
                  disabled={oblSaving}
                >
                  {oblSaving ? "Registrando…" : "Registrar obligación"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ReceiveInvoiceModal
        open={receiveModalOpen}
        suppliers={suppliers}
        defaultSupplierId={selectedId}
        onClose={() => setReceiveModalOpen(false)}
        onSuccess={async (targetSupplierId, message) => {
          setBanner({ tone: "ok", text: message });
          await loadData(targetSupplierId);
        }}
      />
    </div>
  );
}
