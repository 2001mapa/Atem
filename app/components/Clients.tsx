"use client";

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  ChevronRight,
  Copy,
  Edit3,
  Link2,
  Lock,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  UserRoundPlus,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  buildInvitationWhatsAppUrl,
  formatInvitationDurationLabel,
  isInvitationExpired,
} from "@/lib/invitations/expiration";

type Channel = "retail" | "wholesale";
type ClientTab = "customers" | "invitations";
type Mode = "loading" | "error" | "unauthenticated" | "live";

type AdminSessionInfo = {
  authenticated: boolean;
  fullName: string | null;
  role: "owner" | "admin" | "operator" | "viewer" | null;
  organizationId: string | null;
};

type ApiCustomer = {
  id: string;
  channel: Channel;
  full_name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  active: boolean;
  created_at: string;
  confirmedOrdersCount: number;
  confirmedSalesTotal: number;
  pendingOrdersCount: number;
  pendingOrdersTotal: number;
  outstandingBalance: number;
  totalPaid: number;
  lastConfirmedPurchaseAt: string | null;
  orders_count: number;
  total_purchased: number;
  average_ticket: number;
  last_purchase_at: string | null;
  receivable: number;
};

type ApiMetrics = {
  totalCustomers: number;
  retailCustomers: number;
  wholesaleCustomers: number;
  activeCustomers: number;
  newThisPeriod: number;
  repeatCustomers: number;
  identifiedSales: number;
  averageTicket: number;
  pendingReceivable: number;
  pendingOrdersCount: number;
  pendingOrdersTotal: number;
  totalPaid: number;
};

type ApiCustomerDetail = {
  customer: {
    id: string;
    channel: Channel;
    full_name: string;
    phone: string | null;
    email: string | null;
    notes: string | null;
    active: boolean;
    created_at: string;
  };
  stats: {
    confirmedOrdersCount: number;
    confirmedSalesTotal: number;
    pendingOrdersCount: number;
    pendingOrdersTotal: number;
    outstandingBalance: number;
    totalPaid: number;
    averageTicket: number;
    lastConfirmedPurchaseAt: string | null;
    ordersCount: number;
    totalPurchased: number;
    lastPurchaseAt: string | null;
    receivable: number;
  };
  recentOrders: {
    id: string;
    order_number: number;
    channel: Channel;
    source: string;
    status: string;
    paymentStatus?: "unpaid" | "partially_paid" | "paid";
    total: number;
    paidAmount: number;
    outstandingBalance: number;
    created_at: string;
  }[];
  recentInvitations: {
    id: string;
    channel: Channel;
    status: "pending" | "used" | "expired" | "revoked";
    expires_at: string | null;
    created_at: string;
  }[];
  activeSessions: {
    id: string;
    channel: Channel;
    expires_at: string | null;
    created_at: string;
  }[];
};

type ApiInvitation = {
  id: string;
  channel: Channel;
  status: "pending" | "used" | "expired" | "revoked";
  recipient_name: string | null;
  recipient_phone: string | null;
  recipient_email: string | null;
  use_count: number;
  max_uses: number;
  expires_at: string | null;
  created_at: string;
  customer_id: string | null;
};

type ReissueTarget = {
  mode: "reissue" | "replace";
  customerId: string | null;
  replaceInvitationId: string | null;
  recipientName: string;
  recipientPhone: string | null;
  recipientEmail: string | null;
  currentChannel: Channel;
};

function orderStatusLabel(status: string): string {
  switch (status) {
    case "pending_confirmation":
      return "Pendiente de confirmación y pago";
    case "confirmed":
      return "Compra confirmada";
    case "preparing":
      return "En preparación";
    case "ready":
      return "Listo";
    case "delivered":
      return "Entregado";
    default:
      return status;
  }
}

const currency = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);

const channelName = (channel: Channel) => (channel === "retail" ? "Detal" : "Mayorista");

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase() || "CL";

const shortDate = (iso: string | null) => {
  if (!iso) return "Sin compras";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" });
};

function resolvedInvitationStatus(inv: ApiInvitation): "Pendiente" | "Utilizada" | "Vencida" | "Revocada" {
  if (inv.status === "revoked") return "Revocada";
  if (inv.status === "used") return "Utilizada";
  if (inv.status === "expired" || isInvitationExpired(inv.expires_at)) return "Vencida";
  return "Pendiente";
}

export default function Clients() {
  const [mode, setMode] = useState<Mode>("loading");
  const [session, setSession] = useState<AdminSessionInfo | null>(null);
  const [tab, setTab] = useState<ClientTab>("customers");
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState<"all" | Channel>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");

  // Estado real (solo cuando mode === "live")
  const [customers, setCustomers] = useState<ApiCustomer[]>([]);
  const [metrics, setMetrics] = useState<ApiMetrics | null>(null);
  const [invitations, setInvitations] = useState<ApiInvitation[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ApiCustomerDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [freshInviteLink, setFreshInviteLink] = useState<{ recipient: string; url: string } | null>(null);
  const [copiedFresh, setCopiedFresh] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<ApiInvitation | null>(null);
  const [notice, setNotice] = useState("");

  // Modales
  const [inviteOpen, setInviteOpen] = useState(false);
  const [reissueTarget, setReissueTarget] = useState<ReissueTarget | null>(null);
  const [customerModal, setCustomerModal] = useState<{ mode: "create" } | { mode: "edit"; customer: ApiCustomerDetail["customer"] } | null>(null);

  const flashNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3500);
  }, []);

  const checkSession = useCallback(async () => {
    setMode("loading");
    setDataError("");
    try {
      const res = await fetch("/api/admin/session", { cache: "no-store" });
      if (res.status === 503 || res.status >= 500) {
        setSession(null);
        setMode("error");
        return;
      }
      const data = (await res.json()) as AdminSessionInfo;
      if (res.ok && data.authenticated) {
        setSession(data);
        setMode("live");
      } else {
        setSession(null);
        setMode("unauthenticated");
      }
    } catch {
      setSession(null);
      setMode("error");
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  const loadLiveData = useCallback(async () => {
    setDataLoading(true);
    setDataError("");
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("search", query.trim());
      if (channel !== "all") params.set("channel", channel);
      if (statusFilter !== "all") params.set("status", statusFilter);
      params.set("limit", "100");

      const [custRes, invRes] = await Promise.all([
        fetch(`/api/admin/customers?${params.toString()}`, { cache: "no-store" }),
        fetch("/api/admin/invitations", { cache: "no-store" }),
      ]);

      if (custRes.status === 401 || invRes.status === 401) {
        setMode("unauthenticated");
        return;
      }

      if (!custRes.ok || !invRes.ok) {
        throw new Error("LOAD_FAILED");
      }

      const custJson = await custRes.json();
      const invJson = await invRes.json();
      setCustomers(custJson.customers ?? []);
      setMetrics(custJson.metrics ?? null);
      setInvitations(invJson.invitations ?? []);
    } catch {
      setCustomers([]);
      setMetrics(null);
      setDataError("No pudimos cargar los clientes.");
    } finally {
      setDataLoading(false);
    }
  }, [channel, query, statusFilter]);

  useEffect(() => {
    if (mode !== "live") return;
    const handle = window.setTimeout(() => {
      void loadLiveData();
    }, 180);
    return () => window.clearTimeout(handle);
  }, [mode, loadLiveData]);

  const loadCustomerDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/admin/customers/${id}`, { cache: "no-store" });
      if (res.status === 401) {
        setMode("unauthenticated");
        return;
      }
      if (!res.ok) throw new Error("DETAIL_FAILED");
      const json = (await res.json()) as ApiCustomerDetail;
      setDetail(json);
    } catch {
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const activeCustomerId = selectedId ?? customers[0]?.id ?? null;

  useEffect(() => {
    if (mode !== "live" || !activeCustomerId) {
      setDetail(null);
      return;
    }
    void loadCustomerDetail(activeCustomerId);
  }, [mode, activeCustomerId, loadCustomerDetail]);

  const handleRevoke = async (invitation: ApiInvitation) => {
    setRevokingId(invitation.id);
    setConfirmRevoke(null);
    try {
      const res = await fetch(`/api/admin/invitations/${invitation.id}/revoke`, { method: "POST" });
      if (!res.ok) throw new Error("REVOKE_FAILED");
      flashNotice("Invitación revocada y sesiones asociadas cerradas.");
      await loadLiveData();
      if (activeCustomerId) void loadCustomerDetail(activeCustomerId);
    } catch {
      setDataError("No pudimos revocar la invitación.");
    } finally {
      setRevokingId(null);
    }
  };

  const canManageInvitations = session?.role === "owner" || session?.role === "admin";
  const canEditCustomers =
    session?.role === "owner" || session?.role === "admin" || session?.role === "operator";

  // 1. Estado de verificación inicial
  if (mode === "loading") {
    return (
      <div className="app-page clients-page">
        <div className="clients-state-card">
          <RefreshCw className="spin" />
          <h2>Verificando acceso…</h2>
          <p>Comprobando sesión administrativa de ATEM.</p>
        </div>
      </div>
    );
  }

  // 2. Supabase configurado pero sin sesión administrativa
  if (mode === "unauthenticated") {
    return (
      <div className="app-page clients-page">
        <div className="clients-state-card">
          <div className="portal-invite-icon">
            <Lock />
          </div>
          <span className="kicker">Acceso protegido</span>
          <h2>Inicia sesión para ver clientes reales</h2>
          <p>
            El directorio de clientes, métricas reales e invitaciones privadas requieren una cuenta
            administrativa activa en ATEM.
          </p>
          <Link href="/admin/login?next=/admin" className="clients-primary clients-login-cta">
            Iniciar sesión administrativa <ArrowRight />
          </Link>
        </div>
      </div>
    );
  }

  // 3. Error real de conexión o servicio (nunca mostrar datos ficticios)
  if (mode === "error") {
    return (
      <div className="app-page clients-page">
        <div className="clients-state-card" role="alert">
          <div className="portal-invite-icon error">
            <AlertCircle />
          </div>
          <span className="kicker">Error de conexión</span>
          <h2>No pudimos cargar los clientes.</h2>
          <p>
            Verifica tu conexión o el estado del servidor e intenta nuevamente. No se muestran
            registros ficticios.
          </p>
          <button
            type="button"
            className="clients-primary clients-login-cta"
            onClick={() => void checkSession()}
          >
            <RefreshCw /> Reintentar
          </button>
        </div>
      </div>
    );
  }

  // 4. Modo Real conectado a Supabase
  const pendingInviteCount = invitations.filter(
    (inv) => resolvedInvitationStatus(inv) === "Pendiente"
  ).length;
  const repeatRate =
    metrics && metrics.totalCustomers > 0
      ? Math.round((metrics.repeatCustomers / metrics.totalCustomers) * 100)
      : 0;

  return (
    <div className="app-page clients-page">
      {notice && (
        <div className="success-toast" role="status">
          <Check /> {notice}
        </div>
      )}

      <header className="clients-heading">
        <div>
          <span className="kicker">Relación comercial · Datos reales</span>
          <h1>Clientes</h1>
          <p>Quién compra, cuánto compra y qué precios puede ver</p>
        </div>
        <div className="clients-heading-actions">
          {canEditCustomers && (
            <button
              type="button"
              className="clients-secondary"
              onClick={() => setCustomerModal({ mode: "create" })}
            >
              <Plus /> Nuevo cliente
            </button>
          )}
          {canManageInvitations && (
            <button type="button" className="clients-primary" onClick={() => setInviteOpen(true)}>
              <UserRoundPlus /> Nueva invitación
            </button>
          )}
        </div>
      </header>

      <section className="client-kpis" aria-label="Resumen real de clientes">
        <article className="client-kpi primary">
          <span>Compras confirmadas</span>
          <b>{currency(metrics?.identifiedSales ?? 0)}</b>
          <small>
            Ticket prom. {currency(metrics?.averageTicket ?? 0)} · Saldo pendiente{" "}
            {currency(metrics?.pendingReceivable ?? 0)}
          </small>
        </article>
        <article className="client-kpi">
          <span>Clientes activos</span>
          <b>{metrics?.activeCustomers ?? 0}</b>
          <small>
            {metrics?.totalCustomers ?? 0} totales · +{metrics?.newThisPeriod ?? 0} (30d)
          </small>
        </article>
        <article className="client-kpi">
          <span>Detal</span>
          <b>{metrics?.retailCustomers ?? 0}</b>
          <small>Canal detal</small>
        </article>
        <article className="client-kpi">
          <span>Mayoristas</span>
          <b>{metrics?.wholesaleCustomers ?? 0}</b>
          <small>Canal mayorista</small>
        </article>
        <article className="client-kpi">
          <span>Recompra</span>
          <b>{repeatRate}%</b>
          <small>{metrics?.repeatCustomers ?? 0} con 2+ pedidos</small>
        </article>
      </section>

      {dataError && (
        <div className="clients-error-banner" role="alert">
          <span>{dataError}</span>
          <button type="button" onClick={() => void loadLiveData()}>
            Reintentar
          </button>
        </div>
      )}

      {freshInviteLink && (
        <div className="fresh-invite-banner" role="status">
          <div>
            <b>Enlace generado para {freshInviteLink.recipient}</b>
            <small>
              Cópialo ahora: por seguridad, el token no se guarda y no podrá reconstruirse después.
            </small>
            <code>{freshInviteLink.url}</code>
          </div>
          <div className="fresh-invite-actions">
            <button
              type="button"
              className="clients-primary"
              onClick={async () => {
                await navigator.clipboard?.writeText(freshInviteLink.url);
                setCopiedFresh(true);
                window.setTimeout(() => setCopiedFresh(false), 1800);
              }}
            >
              {copiedFresh ? <Check /> : <Copy />}
              {copiedFresh ? "Copiado" : "Copiar enlace"}
            </button>
            <button
              type="button"
              aria-label="Cerrar aviso de enlace"
              onClick={() => setFreshInviteLink(null)}
            >
              <X />
            </button>
          </div>
        </div>
      )}

      <div className="clients-tabs" role="tablist" aria-label="Gestión de clientes">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "customers"}
          className={tab === "customers" ? "active" : ""}
          onClick={() => setTab("customers")}
        >
          <Users /> Clientes <span>{customers.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "invitations"}
          className={tab === "invitations" ? "active" : ""}
          onClick={() => setTab("invitations")}
        >
          <Link2 /> Invitaciones <span>{pendingInviteCount}</span>
        </button>
      </div>

      {tab === "customers" ? (
        <>
          <section className="client-toolbar">
            <label>
              <Search />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar por nombre, teléfono o correo"
                aria-label="Buscar clientes"
              />
            </label>
            <div className="client-filters-wrap">
              <div role="group" aria-label="Filtrar clientes por canal">
                {(
                  [
                    ["all", "Todos"],
                    ["retail", "Detal"],
                    ["wholesale", "Mayoristas"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    type="button"
                    key={value}
                    className={channel === value ? "active" : ""}
                    onClick={() => setChannel(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <select
                aria-label="Filtrar por estado"
                className="client-status-select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "inactive")}
              >
                <option value="all">Todos los estados</option>
                <option value="active">Activos</option>
                <option value="inactive">Inactivos</option>
              </select>
            </div>
          </section>

          <section className={`clients-workspace ${selectedId ? "detail-open" : ""}`}>
            <div className="customer-list-panel">
              <header>
                <div>
                  <h2>Directorio</h2>
                  <small>
                    {dataLoading ? "Cargando…" : `${customers.length} resultados`}
                  </small>
                </div>
                <span>Última compra</span>
              </header>
              {dataLoading && customers.length === 0 ? (
                <div className="clients-empty-inline">Cargando clientes…</div>
              ) : customers.length === 0 ? (
                <div className="clients-empty-inline">
                  <p>
                    {query.trim() || channel !== "all" || statusFilter !== "all"
                      ? "No hay clientes con estos filtros."
                      : "Aún no tienes clientes registrados."}
                  </p>
                  <div className="clients-empty-actions">
                    {canManageInvitations && (
                      <button
                        type="button"
                        className="clients-primary"
                        onClick={() => setInviteOpen(true)}
                      >
                        <UserRoundPlus /> Nueva invitación
                      </button>
                    )}
                    {canEditCustomers && (
                      <button
                        type="button"
                        className="clients-secondary"
                        onClick={() => setCustomerModal({ mode: "create" })}
                      >
                        <Plus /> Nuevo cliente
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="customer-list">
                  {customers.map((customer) => (
                    <button
                      type="button"
                      key={customer.id}
                      className={activeCustomerId === customer.id ? "selected" : ""}
                      onClick={() => setSelectedId(customer.id)}
                    >
                      <span className="customer-avatar">{initialsOf(customer.full_name)}</span>
                      <span className="customer-main">
                        <b>{customer.full_name}</b>
                        <small>{customer.phone ?? customer.email ?? "Sin contacto"}</small>
                        <em className={`channel-pill ${customer.channel}`}>
                          {channelName(customer.channel)}
                        </em>
                      </span>
                      <span className="customer-sales">
                        <b>{currency(customer.confirmedSalesTotal)}</b>
                        <small>
                          {customer.confirmedOrdersCount} confirmados
                          {customer.pendingOrdersCount > 0
                            ? ` · ${customer.pendingOrdersCount} pend.`
                            : ""}
                        </small>
                      </span>
                      <span className="customer-last">
                        <b>
                          {customer.outstandingBalance > 0
                            ? currency(customer.outstandingBalance)
                            : shortDate(customer.lastConfirmedPurchaseAt)}
                        </b>
                        <small className={customer.outstandingBalance > 0 ? "warning" : customer.active ? "active" : "inactive"}>
                          {customer.outstandingBalance > 0
                            ? "Saldo pendiente"
                            : customer.active
                              ? "Activo"
                              : "Inactivo"}
                        </small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <LiveCustomerDetail
              detail={detail}
              loading={detailLoading}
              canEdit={canEditCustomers}
              canReissue={canManageInvitations}
              onBack={() => setSelectedId(null)}
              onEdit={() => {
                if (detail) setCustomerModal({ mode: "edit", customer: detail.customer });
              }}
              onReissue={() => {
                if (!detail) return;
                setReissueTarget({
                  mode: "reissue",
                  customerId: detail.customer.id,
                  replaceInvitationId: null,
                  recipientName: detail.customer.full_name,
                  recipientPhone: detail.customer.phone,
                  recipientEmail: detail.customer.email,
                  currentChannel: detail.customer.channel,
                });
              }}
            />
          </section>
        </>
      ) : (
        <section className="invitations-panel">
          <header>
            <div>
              <h2>Invitaciones de acceso</h2>
              <p>Cada enlace fija el canal detal o mayorista desde el servidor</p>
            </div>
            {canManageInvitations && (
              <button type="button" className="clients-primary" onClick={() => setInviteOpen(true)}>
                <Plus /> Crear invitación
              </button>
            )}
          </header>
          <div className="invitation-security">
            <ShieldCheck />
            <div>
              <b>El enlace original solo se muestra al crearlo</b>
              <span>
                En base de datos únicamente se guarda el hash HMAC-SHA256. Revocar una invitación
                utilizada cierra sus sesiones activas.
              </span>
            </div>
          </div>

          {dataLoading && invitations.length === 0 ? (
            <div className="clients-empty-inline">Cargando invitaciones…</div>
          ) : invitations.length === 0 ? (
            <div className="clients-empty-inline">
              <p>Aún no has creado invitaciones.</p>
            </div>
          ) : (
            <div className="invitation-list">
              {invitations.map((invite) => {
                const label = resolvedInvitationStatus(invite);
                const canRevoke =
                  canManageInvitations && (label === "Pendiente" || label === "Utilizada");
                return (
                  <article key={invite.id} className="invitation-grid-row">
                    <div className="invite-recipient">
                      <span>{initialsOf(invite.recipient_name ?? "IN")}</span>
                      <div>
                        <b>{invite.recipient_name ?? "Sin nombre"}</b>
                        <small>{invite.recipient_phone ?? invite.recipient_email ?? "—"}</small>
                      </div>
                    </div>
                    <div className="invite-col invite-col-channel">
                      <small className="invite-col-label">Canal</small>
                      <span className={`channel-pill ${invite.channel}`}>
                        {channelName(invite.channel)}
                      </span>
                    </div>
                    <div className="invite-date invite-col-created">
                      <small>Creada</small>
                      <b>{shortDate(invite.created_at)}</b>
                    </div>
                    <div className="invite-date invite-col-expires">
                      <small>Vence</small>
                      <b>{invite.expires_at === null ? "Sin vencimiento" : shortDate(invite.expires_at)}</b>
                    </div>
                    <div className="invite-col invite-col-status">
                      <small className="invite-col-label">Estado</small>
                      <span className={`invite-status ${label.toLowerCase()}`}>{label}</span>
                    </div>
                    <div className="invite-col invite-col-actions">
                      <small className="invite-col-label">Acciones</small>
                      <div className="invite-actions-group">
                        {canManageInvitations && label === "Pendiente" && (
                          <button
                            type="button"
                            className="copy-invite reissue-invite"
                            onClick={() =>
                              setReissueTarget({
                                mode: "replace",
                                customerId: invite.customer_id,
                                replaceInvitationId: invite.id,
                                recipientName: invite.recipient_name ?? "Cliente",
                                recipientPhone: invite.recipient_phone,
                                recipientEmail: invite.recipient_email,
                                currentChannel: invite.channel,
                              })
                            }
                          >
                            <RefreshCw aria-hidden="true" />
                            <span>Reemplazar enlace</span>
                          </button>
                        )}
                        {canManageInvitations &&
                          (label === "Utilizada" || label === "Revocada" || label === "Vencida") &&
                          invite.customer_id && (
                            <button
                              type="button"
                              className="copy-invite reissue-invite"
                              onClick={() =>
                                setReissueTarget({
                                  mode: "reissue",
                                  customerId: invite.customer_id,
                                  replaceInvitationId: null,
                                  recipientName: invite.recipient_name ?? "Cliente",
                                  recipientPhone: invite.recipient_phone,
                                  recipientEmail: invite.recipient_email,
                                  currentChannel: invite.channel,
                                })
                              }
                            >
                              <Link2 aria-hidden="true" />
                              <span>Crear nuevo enlace</span>
                            </button>
                          )}
                        {canRevoke ? (
                          <button
                            type="button"
                            className="copy-invite revoke-invite"
                            disabled={revokingId === invite.id}
                            onClick={() => {
                              if (label === "Utilizada") {
                                setConfirmRevoke(invite);
                              } else {
                                void handleRevoke(invite);
                              }
                            }}
                          >
                            <Ban aria-hidden="true" />
                            <span>{revokingId === invite.id ? "Revocando…" : "Revocar"}</span>
                          </button>
                        ) : !canManageInvitations ||
                          (!invite.customer_id && label !== "Pendiente") ? (
                          <span className="invite-no-action">—</span>
                        ) : null}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {inviteOpen && (
        <LiveInvitationModal
          onClose={() => setInviteOpen(false)}
          onCreated={async (recipient, url) => {
            setInviteOpen(false);
            setTab("invitations");
            setFreshInviteLink({ recipient, url });
            flashNotice("Invitación creada correctamente.");
            await loadLiveData();
          }}
        />
      )}

      {reissueTarget && (
        <ReissueInvitationModal
          target={reissueTarget}
          onClose={() => setReissueTarget(null)}
          onIssued={async () => {
            flashNotice(
              reissueTarget.mode === "replace"
                ? "Enlace reemplazado correctamente."
                : "Nuevo enlace generado correctamente."
            );
            await loadLiveData();
            if (selectedId) {
              await loadCustomerDetail(selectedId);
            }
          }}
        />
      )}

      {customerModal && (
        <CustomerFormModal
          modal={customerModal}
          onClose={() => setCustomerModal(null)}
          onSaved={async (savedId, message) => {
            setCustomerModal(null);
            flashNotice(message);
            await loadLiveData();
            setSelectedId(savedId);
            await loadCustomerDetail(savedId);
          }}
        />
      )}

      {confirmRevoke && (
        <div className="overlay invite-overlay" onMouseDown={() => setConfirmRevoke(null)}>
          <section
            className="confirm-revoke-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar revocación de invitación utilizada"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <h3>¿Revocar invitación utilizada?</h3>
            <p>
              La invitación de <b>{confirmRevoke.recipient_name ?? "este cliente"}</b> ya fue
              activada. Al revocarla, se cerrarán de inmediato todas sus sesiones activas del
              catálogo privado.
            </p>
            <footer>
              <button type="button" onClick={() => setConfirmRevoke(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="danger-action"
                onClick={() => void handleRevoke(confirmRevoke)}
              >
                Revocar y cerrar sesiones
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}

function LiveCustomerDetail({
  detail,
  loading,
  canEdit,
  canReissue,
  onBack,
  onEdit,
  onReissue,
}: {
  detail: ApiCustomerDetail | null;
  loading: boolean;
  canEdit: boolean;
  canReissue: boolean;
  onBack: () => void;
  onEdit: () => void;
  onReissue: () => void;
}) {
  if (loading && !detail) {
    return (
      <aside className="customer-detail empty">
        <Users />
        <h2>Cargando cliente…</h2>
      </aside>
    );
  }
  if (!detail) {
    return (
      <aside className="customer-detail empty">
        <Users />
        <h2>Selecciona un cliente</h2>
        <p>Aquí verás sus pedidos, invitaciones y sesiones activas.</p>
      </aside>
    );
  }

  const { customer, stats, recentOrders, recentInvitations, activeSessions } = detail;

  return (
    <aside className="customer-detail">
      <button type="button" className="customer-mobile-back" onClick={onBack}>
        <ArrowLeft /> Todos los clientes
      </button>
      <header>
        <span className="customer-avatar large">{initialsOf(customer.full_name)}</span>
        <div>
          <small>
            Cliente {channelName(customer.channel).toLowerCase()} ·{" "}
            {customer.active ? "Activo" : "Inactivo"}
          </small>
          <h2>{customer.full_name}</h2>
          <p>{customer.phone ?? customer.email ?? "Sin contacto"}</p>
        </div>
        {canEdit && (
          <button type="button" aria-label={`Editar a ${customer.full_name}`} onClick={onEdit}>
            <Edit3 />
          </button>
        )}
      </header>
      <div className="customer-value">
        <span>Compras confirmadas</span>
        <b>{currency(stats.confirmedSalesTotal)}</b>
        <small>
          {stats.confirmedOrdersCount}{" "}
          {stats.confirmedOrdersCount === 1 ? "compra confirmada" : "compras confirmadas"} · Ticket
          prom. {currency(stats.averageTicket)}
        </small>
      </div>
      <div className="customer-detail-grid">
        <div>
          <span>Pedidos pendientes</span>
          <b>{stats.pendingOrdersCount}</b>
          <small>{currency(stats.pendingOrdersTotal)}</small>
        </div>
        <div>
          <span>Saldo pendiente</span>
          <b className={stats.outstandingBalance > 0 ? "warning" : ""}>
            {currency(stats.outstandingBalance)}
          </b>
        </div>
        <div>
          <span>Total pagado</span>
          <b>{currency(stats.totalPaid)}</b>
        </div>
        <div>
          <span>Última compra</span>
          <b>{shortDate(stats.lastConfirmedPurchaseAt)}</b>
        </div>
      </div>
      <section className="customer-access">
        <div>
          <ShieldCheck />
          <span>
            <b>Acceso fijado como {channelName(customer.channel)}</b>
            <small>
              {activeSessions.length}{" "}
              {activeSessions.length === 1 ? "sesión activa" : "sesiones activas"} ·{" "}
              {recentInvitations.length} invitaciones
            </small>
          </span>
        </div>
        <div className="customer-access-actions">
          {canReissue && customer.active && (customer.phone || customer.email) && (
            <button
              type="button"
              className="customer-reissue-btn"
              onClick={onReissue}
            >
              <Link2 aria-hidden="true" />
              <span>Crear nuevo enlace</span>
            </button>
          )}
          {canEdit && (
            <button type="button" onClick={onEdit}>
              Editar
            </button>
          )}
        </div>
      </section>
      {customer.notes && (
        <section className="customer-notes-box">
          <small>Notas</small>
          <p>{customer.notes}</p>
        </section>
      )}
      <section className="customer-history">
        <div className="customer-history-head">
          <h3>Historial reciente</h3>
          <Link
            href={`/admin/pedidos?search=${encodeURIComponent(customer.phone || customer.full_name)}`}
            className="customer-all-orders-link"
          >
            Ver todos los pedidos
          </Link>
        </div>
        {recentOrders.length === 0 ? (
          <p className="customer-empty-history">Aún no hay pedidos registrados para este cliente.</p>
        ) : (
          recentOrders.map((order) => {
            const payBadgeLabel =
              order.paymentStatus === "paid"
                ? "Pagado"
                : order.paymentStatus === "partially_paid"
                  ? "Abono parcial"
                  : "Sin pago";
            return (
              <div className="customer-order" key={order.id}>
                <span>
                  <ShoppingBag />
                </span>
                <div>
                  <b>
                    Pedido #{order.order_number}{" "}
                    <span className={`order-channel-badge ${order.channel}`}>
                      {order.channel === "wholesale" ? "Mayorista" : "Detal"}
                    </span>
                  </b>
                  <small>
                    <span className={`customer-order-status ${order.status}`}>
                      {orderStatusLabel(order.status)}
                    </span>{" "}
                    ·{" "}
                    <span className={`order-pay-pill ${order.paymentStatus ?? "unpaid"}`}>
                      {payBadgeLabel}
                    </span>{" "}
                    · {shortDate(order.created_at)}
                  </small>
                  <small className="customer-order-amounts">
                    Total {currency(order.total)} · Pagado {currency(order.paidAmount)} · Saldo{" "}
                    {currency(order.outstandingBalance)}
                  </small>
                </div>
                <strong>{currency(order.total)}</strong>
              </div>
            );
          })
        )}
      </section>
    </aside>
  );
}

function LiveInvitationModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (recipient: string, url: string) => Promise<void>;
}) {
  const [channel, setChannel] = useState<Channel>("retail");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [days, setDays] = useState("7");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const isNever = days === "never";
      const res = await fetch("/api/admin/invitations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel,
          recipientName: name,
          recipientPhone: phone || undefined,
          recipientEmail: email || undefined,
          ...(isNever ? { neverExpires: true } : { expiresInDays: Number(days) }),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.url) {
        throw new Error(json.error || "INVITATION_CREATE_FAILED");
      }
      await onCreated(name.trim(), json.url);
    } catch {
      setError("No pudimos crear la invitación. Verifica los datos e intenta nuevamente.");
      setPending(false);
    }
  };

  return (
    <div className="overlay invite-overlay" onMouseDown={onClose}>
      <form
        className="invitation-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Crear invitación de cliente"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <div className="invite-modal-head">
          <div>
            <span className="kicker">Acceso al catálogo</span>
            <h2>Nueva invitación</h2>
            <p>El tipo de cliente quedará fijado en este enlace.</p>
          </div>
          <button type="button" aria-label="Cerrar" onClick={onClose}>
            <X />
          </button>
        </div>
        <div className="invite-form">
          <fieldset>
            <legend>¿Qué precios podrá ver?</legend>
            <div className="invite-channel-options">
              <button
                type="button"
                className={channel === "retail" ? "active" : ""}
                onClick={() => setChannel("retail")}
              >
                <span>
                  <ShoppingBag />
                </span>
                <b>Cliente detal</b>
                <small>Precios al público e incentivo de envío</small>
                {channel === "retail" && <Check />}
              </button>
              <button
                type="button"
                className={channel === "wholesale" ? "active" : ""}
                onClick={() => setChannel("wholesale")}
              >
                <span>
                  <Users />
                </span>
                <b>Cliente mayorista</b>
                <small>Precios mayoristas y escalas por volumen</small>
                {channel === "wholesale" && <Check />}
              </button>
            </div>
          </fieldset>
          <label>
            Nombre o negocio
            <input
              autoFocus
              required
              minLength={2}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ej. Joyería Valentina"
            />
          </label>
          <label>
            WhatsApp
            <input
              inputMode="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="300 000 0000"
            />
          </label>
          <label>
            Correo electrónico (opcional si hay WhatsApp)
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="cliente@ejemplo.com"
            />
          </label>
          <label>
            Vigencia del acceso
            <select value={days} onChange={(event) => setDays(event.target.value)}>
              <option value="1">24 horas</option>
              <option value="7">7 días</option>
              <option value="15">15 días</option>
              <option value="30">30 días</option>
              <option value="never">Sin vencimiento</option>
            </select>
          </label>
          <p className="invite-indefinite-note">
            {days === "never"
              ? "El acceso permanecerá activo hasta que lo revoques."
              : "El enlace debe usarse dentro del periodo seleccionado. Al activarlo, el cliente conservará el acceso por ese mismo periodo."}
          </p>
          {error && (
            <div className="portal-form-error" role="alert">
              {error}
            </div>
          )}
          <div className="invite-preview">
            <Link2 />
            <div>
              <b>Se creará un enlace real de un solo uso</b>
              <span>
                Canal: {channelName(channel)} · Vigencia: {formatInvitationDurationLabel(days)}
              </span>
            </div>
          </div>
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            className="clients-primary"
            disabled={pending || name.trim().length < 2 || (!phone.trim() && !email.trim())}
          >
            {pending ? "Creando…" : <>Crear invitación <ArrowRight /></>}
          </button>
        </footer>
      </form>
    </div>
  );
}

function CustomerFormModal({
  modal,
  onClose,
  onSaved,
}: {
  modal: { mode: "create" } | { mode: "edit"; customer: ApiCustomerDetail["customer"] };
  onClose: () => void;
  onSaved: (id: string, message: string) => Promise<void>;
}) {
  const editing = modal.mode === "edit" ? modal.customer : null;
  const [fullName, setFullName] = useState(editing?.full_name ?? "");
  const [phone, setPhone] = useState(editing?.phone ?? "");
  const [email, setEmail] = useState(editing?.email ?? "");
  const [channel, setChannel] = useState<Channel>(editing?.channel ?? "retail");
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [active, setActive] = useState(editing?.active ?? true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const url = editing ? `/api/admin/customers/${editing.id}` : "/api/admin/customers";
      const method = editing ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          full_name: fullName,
          phone: phone || null,
          email: email || null,
          channel,
          notes: notes || null,
          ...(editing ? { active } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "CUSTOMER_ALREADY_EXISTS" || json.error === "CUSTOMER_CONTACT_CONFLICT") {
          throw new Error("Ya existe otro cliente con ese teléfono o correo.");
        }
        if (json.error === "SESSION_REVOKE_FAILED") {
          throw new Error("El canal se actualizó pero no pudimos cerrar las sesiones activas. Intenta nuevamente.");
        }
        throw new Error("No pudimos guardar el cliente. Revisa los campos.");
      }
      const changedChannel = Boolean(editing && channel !== editing.channel);
      await onSaved(
        json.customer.id,
        changedChannel
          ? "Canal actualizado y sesiones anteriores cerradas. Crea y envía una nueva invitación."
          : editing
            ? "Cliente actualizado correctamente."
            : "Cliente registrado correctamente."
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Error al guardar cliente.");
      setPending(false);
    }
  };

  return (
    <div className="overlay invite-overlay" onMouseDown={onClose}>
      <form
        className="invitation-modal"
        role="dialog"
        aria-modal="true"
        aria-label={editing ? "Editar cliente" : "Nuevo cliente"}
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <div className="invite-modal-head">
          <div>
            <span className="kicker">{editing ? "Editar cliente" : "Nuevo registro"}</span>
            <h2>{editing ? editing.full_name : "Registrar cliente"}</h2>
            <p>El canal define los precios autorizados para este cliente.</p>
          </div>
          <button type="button" aria-label="Cerrar" onClick={onClose}>
            <X />
          </button>
        </div>
        <div className="invite-form">
          <label>
            Nombre completo o negocio
            <input
              autoFocus
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ej. Joyería Valentina"
            />
          </label>
          <label>
            WhatsApp
            <input
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="300 000 0000"
            />
          </label>
          <label>
            Correo electrónico
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="cliente@ejemplo.com"
            />
          </label>
          <label>
            Canal de precios
            <select value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
              <option value="retail">Cliente detal</option>
              <option value="wholesale">Cliente mayorista</option>
            </select>
          </label>
          {editing && channel !== editing.channel && (
            <div className="channel-change-warning" role="alert">
              Al cambiar el canal se cerrará el acceso actual. Debes enviar una nueva invitación.
            </div>
          )}
          <label>
            Notas internas (opcional)
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Condiciones, ciudad o referencia"
            />
          </label>
          {editing && (
            <label className="customer-active-toggle">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              <span>Cliente activo (puede acceder al catálogo privado)</span>
            </label>
          )}
          {error && (
            <div className="portal-form-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            className="clients-primary"
            disabled={pending || fullName.trim().length < 2 || (!phone.trim() && !email.trim())}
          >
            {pending ? "Guardando…" : editing ? "Guardar cambios" : "Crear cliente"}
          </button>
        </footer>
      </form>
    </div>
  );
}

function ReissueInvitationModal({
  target,
  onClose,
  onIssued,
}: {
  target: ReissueTarget;
  onClose: () => void;
  onIssued: () => Promise<void>;
}) {
  const [selectedChannel, setSelectedChannel] = useState<Channel>(target.currentChannel);
  const [confirmChannelChange, setConfirmChannelChange] = useState(false);
  const [days, setDays] = useState("7");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [createdResult, setCreatedResult] = useState<{
    url: string;
    channel: Channel;
    expirationLabel: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const isChannelChange = selectedChannel !== target.currentChannel;

  const handleClose = useCallback(() => {
    // Al cerrar, el token recién creado se descarta por completo y no puede volver a mostrarse.
    setCreatedResult(null);
    onClose();
  }, [onClose]);

  useEffect(() => {
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [handleClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    if (isChannelChange && !confirmChannelChange) {
      setError("Debes confirmar el cambio de canal antes de continuar.");
      return;
    }

    setPending(true);
    setError("");
    const isNever = days === "never";
    const expirationPayload = isNever
      ? { neverExpires: true }
      : { expiresInDays: Number(days) };

    try {
      const endpoint = target.customerId
        ? `/api/admin/customers/${target.customerId}/invitations`
        : "/api/admin/invitations";

      const body = target.customerId
        ? {
            channel: selectedChannel,
            confirmChannelChange: isChannelChange ? confirmChannelChange : undefined,
            replaceInvitationId: target.replaceInvitationId ?? undefined,
            ...expirationPayload,
          }
        : {
            channel: selectedChannel,
            recipientName: target.recipientName,
            recipientPhone: target.recipientPhone ?? undefined,
            recipientEmail: target.recipientEmail ?? undefined,
            replaceInvitationId: target.replaceInvitationId ?? undefined,
            ...expirationPayload,
          };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.url) {
        if (json.error === "CUSTOMER_INACTIVE") {
          throw new Error("Este cliente está inactivo. Actívalo antes de crear un enlace.");
        }
        if (json.error === "CHANNEL_CHANGE_CONFIRMATION_REQUIRED") {
          throw new Error("Debes confirmar el cambio de canal antes de generar el enlace.");
        }
        throw new Error("No pudimos generar el nuevo enlace. Intenta nuevamente.");
      }

      setCreatedResult({
        url: String(json.url),
        channel: selectedChannel,
        expirationLabel: String(json.expirationLabel ?? formatInvitationDurationLabel(days)),
      });
      await onIssued();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No pudimos generar el nuevo enlace. Intenta nuevamente."
      );
    } finally {
      setPending(false);
    }
  };

  const whatsappShareUrl = createdResult
    ? buildInvitationWhatsAppUrl({
        recipientName: target.recipientName,
        recipientPhone: target.recipientPhone,
        channel: createdResult.channel,
        url: createdResult.url,
      })
    : null;

  return (
    <div className="overlay invite-overlay" onMouseDown={handleClose}>
      <div
        className="invitation-modal"
        role="dialog"
        aria-modal="true"
        aria-label={target.mode === "replace" ? "Reemplazar enlace de invitación" : "Crear nuevo enlace de cliente"}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="invite-modal-head">
          <div>
            <span className="kicker">
              {target.mode === "replace" ? "Invitación pendiente" : "Acceso del cliente"}
            </span>
            <h2>
              {createdResult
                ? "Nuevo enlace listo"
                : target.mode === "replace"
                  ? "Reemplazar enlace"
                  : "Crear nuevo enlace"}
            </h2>
            <p>
              {createdResult
                ? "Compártelo ahora. Por seguridad, no volverá a mostrarse al cerrar esta ventana."
                : "Por seguridad, el enlace anterior no puede recuperarse. Se generará uno nuevo."}
            </p>
          </div>
          <button type="button" aria-label="Cerrar" onClick={handleClose}>
            <X />
          </button>
        </div>

        {createdResult ? (
          <>
            <div className="invite-form">
              <div className="reissue-success-panel">
                <div className="reissue-success-meta">
                  <div>
                    <small>Cliente</small>
                    <b>{target.recipientName}</b>
                  </div>
                  <div>
                    <small>Canal</small>
                    <b>{channelName(createdResult.channel)}</b>
                  </div>
                  <div>
                    <small>Vigencia</small>
                    <b>{createdResult.expirationLabel}</b>
                  </div>
                </div>

                <div className="reissue-url-box">
                  <code>{createdResult.url}</code>
                </div>

                <div className="reissue-share-actions">
                  <button
                    type="button"
                    className="clients-primary"
                    onClick={async () => {
                      await navigator.clipboard?.writeText(createdResult.url);
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 2000);
                    }}
                  >
                    {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                    <span>{copied ? "Enlace copiado" : "Copiar enlace"}</span>
                  </button>

                  {whatsappShareUrl && (
                    <a
                      href={whatsappShareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="reissue-whatsapp-btn"
                    >
                      <MessageCircle aria-hidden="true" />
                      <span>WhatsApp</span>
                    </a>
                  )}
                </div>

                <p className="invite-indefinite-note">
                  Visualización única: este enlace no se guarda en texto plano y no podrá recuperarse
                  después de cerrar.
                </p>
              </div>
            </div>
            <footer>
              <button type="button" className="clients-primary" onClick={handleClose}>
                Listo
              </button>
            </footer>
          </>
        ) : (
          <form onSubmit={submit} style={{ display: "contents" }}>
            <div className="invite-form">
              <div className="reissue-prefill-box">
                <div>
                  <small>Cliente</small>
                  <b>{target.recipientName}</b>
                </div>
                {target.recipientPhone && (
                  <div>
                    <small>WhatsApp</small>
                    <b>{target.recipientPhone}</b>
                  </div>
                )}
                {target.recipientEmail && (
                  <div>
                    <small>Correo</small>
                    <b>{target.recipientEmail}</b>
                  </div>
                )}
              </div>

              <label>
                Canal de precios
                <select
                  value={selectedChannel}
                  onChange={(event) => {
                    const next = event.target.value as Channel;
                    setSelectedChannel(next);
                    if (next === target.currentChannel) {
                      setConfirmChannelChange(false);
                    }
                  }}
                >
                  <option value="retail">Detal</option>
                  <option value="wholesale">Mayorista</option>
                </select>
              </label>

              {isChannelChange && (
                <div className="invite-channel-warning" role="alert">
                  <p>Cambiar el canal cerrará las sesiones actuales del cliente.</p>
                  <label className="invite-confirm-check">
                    <input
                      type="checkbox"
                      checked={confirmChannelChange}
                      onChange={(event) => setConfirmChannelChange(event.target.checked)}
                    />
                    <span>Confirmo cambiar el canal y cerrar las sesiones activas</span>
                  </label>
                </div>
              )}

              <label>
                Vigencia del acceso
                <select value={days} onChange={(event) => setDays(event.target.value)}>
                  <option value="1">24 horas</option>
                  <option value="7">7 días</option>
                  <option value="15">15 días</option>
                  <option value="30">30 días</option>
                  <option value="never">Sin vencimiento</option>
                </select>
              </label>

              <p className="invite-indefinite-note">
                {days === "never"
                  ? "El acceso permanecerá activo hasta que lo revoques."
                  : "El enlace debe usarse dentro del periodo seleccionado. Al activarlo, el cliente conservará el acceso por ese mismo periodo."}
              </p>

              {error && (
                <div className="portal-form-error" role="alert">
                  {error}
                </div>
              )}

              <div className="invite-preview">
                <Link2 />
                <div>
                  <b>
                    {target.mode === "replace"
                      ? "La invitación pendiente anterior será revocada"
                      : isChannelChange
                        ? "Se cambiará el canal y se emitirá un nuevo enlace"
                        : "Las sesiones activas actuales se conservarán"}
                  </b>
                  <span>
                    Canal: {channelName(selectedChannel)} · Vigencia:{" "}
                    {formatInvitationDurationLabel(days)}
                  </span>
                </div>
              </div>
            </div>

            <footer>
              <button type="button" onClick={handleClose}>
                Cancelar
              </button>
              <button
                type="submit"
                className="clients-primary"
                disabled={pending || (isChannelChange && !confirmChannelChange)}
              >
                {pending
                  ? "Generando…"
                  : target.mode === "replace"
                    ? "Reemplazar enlace"
                    : "Generar enlace"}
              </button>
            </footer>
          </form>
        )}
      </div>
    </div>
  );
}
