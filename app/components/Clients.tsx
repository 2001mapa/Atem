"use client";

import {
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
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Channel = "retail" | "wholesale";
type ClientTab = "customers" | "invitations";
type Mode = "loading" | "demo" | "unauthenticated" | "live";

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
    ordersCount: number;
    totalPurchased: number;
    averageTicket: number;
    lastPurchaseAt: string | null;
    receivable: number;
  };
  recentOrders: {
    id: string;
    order_number: number;
    channel: Channel;
    source: string;
    status: string;
    total: number;
    created_at: string;
  }[];
  recentInvitations: {
    id: string;
    channel: Channel;
    status: "pending" | "used" | "expired" | "revoked";
    expires_at: string;
    created_at: string;
  }[];
  activeSessions: {
    id: string;
    channel: Channel;
    expires_at: string;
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
  expires_at: string;
  created_at: string;
  customer_id: string | null;
};

// Datos exclusivos del modo demo cuando Supabase no está configurado en el entorno.
type DemoCustomer = {
  id: string;
  initials: string;
  name: string;
  phone: string;
  channel: Channel;
  orders: number;
  total: number;
  average: number;
  lastPurchase: string;
  status: "Activo" | "Inactivo";
  receivable: number;
};

type DemoInvitation = {
  id: string;
  recipient: string;
  phone: string;
  channel: Channel;
  status: "Pendiente" | "Utilizada" | "Vencida" | "Revocada";
  created: string;
  expires: string;
  link: string;
};

const demoCustomers: DemoCustomer[] = [
  { id: "demo-1", initials: "JV", name: "Joyería Valentina", phone: "300 456 7821", channel: "wholesale", orders: 9, total: 4200000, average: 466667, lastPurchase: "28 nov 2026", status: "Activo", receivable: 0 },
  { id: "demo-2", initials: "AL", name: "Accesorios Luna", phone: "315 908 2140", channel: "wholesale", orders: 7, total: 3150000, average: 450000, lastPurchase: "25 nov 2026", status: "Activo", receivable: 850000 },
  { id: "demo-3", initials: "CM", name: "Carolina Mejía", phone: "301 220 4587", channel: "retail", orders: 4, total: 682000, average: 170500, lastPurchase: "24 nov 2026", status: "Activo", receivable: 0 },
  { id: "demo-4", initials: "DM", name: "Distribuciones Mía", phone: "312 884 1920", channel: "wholesale", orders: 6, total: 2480000, average: 413333, lastPurchase: "19 nov 2026", status: "Activo", receivable: 420000 },
  { id: "demo-5", initials: "SP", name: "Sofía Pérez", phone: "300 711 0932", channel: "retail", orders: 3, total: 447000, average: 149000, lastPurchase: "11 nov 2026", status: "Activo", receivable: 0 },
  { id: "demo-6", initials: "BA", name: "Boutique Aurora", phone: "318 440 7510", channel: "wholesale", orders: 4, total: 1350000, average: 337500, lastPurchase: "18 oct 2026", status: "Inactivo", receivable: 0 },
];

const initialDemoInvitations: DemoInvitation[] = [
  { id: "inv-1", recipient: "Mariana López", phone: "300 820 1945", channel: "retail", status: "Pendiente", created: "1 dic 2026", expires: "8 dic 2026", link: "https://atem.vercel.app/invitacion/demo-detal" },
  { id: "inv-2", recipient: "Brillos del Caribe", phone: "315 602 8831", channel: "wholesale", status: "Utilizada", created: "28 nov 2026", expires: "5 dic 2026", link: "https://atem.vercel.app/invitacion/demo-mayor" },
  { id: "inv-3", recipient: "Andrea Gómez", phone: "301 905 6602", channel: "retail", status: "Vencida", created: "20 nov 2026", expires: "27 nov 2026", link: "https://atem.vercel.app/invitacion/demo-vencida" },
];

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
  if (inv.status === "expired" || new Date(inv.expires_at) <= new Date()) return "Vencida";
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
  const [customerModal, setCustomerModal] = useState<{ mode: "create" } | { mode: "edit"; customer: ApiCustomerDetail["customer"] } | null>(null);

  // Estado exclusivo modo demo
  const [demoSelected, setDemoSelected] = useState<DemoCustomer | null>(null);
  const [demoInvites, setDemoInvites] = useState<DemoInvitation[]>(initialDemoInvitations);

  const flashNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 3500);
  }, []);

  const checkSession = useCallback(async () => {
    setMode("loading");
    setDataError("");
    try {
      const res = await fetch("/api/admin/session", { cache: "no-store" });
      if (res.status === 503) {
        setSession(null);
        setMode("demo");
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
      setMode("demo");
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
      setDataError("No pudimos cargar clientes e invitaciones. Intenta recargar.");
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

  // 3. Modo Demo explícito (solo si Supabase no está configurado)
  if (mode === "demo") {
    const filteredDemo = demoCustomers.filter((customer) => {
      const matchesQuery = `${customer.name} ${customer.phone}`
        .toLowerCase()
        .includes(query.toLowerCase());
      return matchesQuery && (channel === "all" || customer.channel === channel);
    });
    const wholesaleSales = demoCustomers
      .filter((c) => c.channel === "wholesale")
      .reduce((sum, c) => sum + c.total, 0);
    const retailSales = demoCustomers
      .filter((c) => c.channel === "retail")
      .reduce((sum, c) => sum + c.total, 0);

    return (
      <div className="app-page clients-page">
        <div className="clients-demo-banner" role="status">
          <ShieldCheck />
          <span>
            <b>Modo demo:</b> Supabase no está configurado en este entorno. Se muestran datos de
            demostración.
          </span>
        </div>

        <header className="clients-heading">
          <div>
            <span className="kicker">Relación comercial</span>
            <h1>Clientes</h1>
            <p>Quién compra, cuánto compra y qué precios puede ver</p>
          </div>
          <button type="button" className="clients-primary" onClick={() => setInviteOpen(true)}>
            <UserRoundPlus /> Nueva invitación
          </button>
        </header>

        <section className="client-kpis" aria-label="Resumen de clientes demo">
          <article className="client-kpi primary">
            <span>Ventas identificadas</span>
            <b>{currency(wholesaleSales + retailSales)}</b>
            <small>Datos de demostración</small>
          </article>
          <article className="client-kpi">
            <span>Clientes activos</span>
            <b>{demoCustomers.filter((c) => c.status === "Activo").length}</b>
            <small>Muestra demo</small>
          </article>
          <article className="client-kpi">
            <span>Detal</span>
            <b>{demoCustomers.filter((c) => c.channel === "retail").length}</b>
            <small>{currency(retailSales)}</small>
          </article>
          <article className="client-kpi">
            <span>Mayoristas</span>
            <b>{demoCustomers.filter((c) => c.channel === "wholesale").length}</b>
            <small>{currency(wholesaleSales)}</small>
          </article>
          <article className="client-kpi">
            <span>Recompra</span>
            <b>42%</b>
            <small>Simulado</small>
          </article>
        </section>

        <div className="clients-tabs" role="tablist" aria-label="Gestión de clientes">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "customers"}
            className={tab === "customers" ? "active" : ""}
            onClick={() => setTab("customers")}
          >
            <Users /> Clientes
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "invitations"}
            className={tab === "invitations" ? "active" : ""}
            onClick={() => setTab("invitations")}
          >
            <Link2 /> Invitaciones{" "}
            <span>{demoInvites.filter((i) => i.status === "Pendiente").length}</span>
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
                  placeholder="Buscar por nombre o teléfono"
                  aria-label="Buscar clientes"
                />
              </label>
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
            </section>
            <section className={`clients-workspace ${demoSelected ? "detail-open" : ""}`}>
              <div className="customer-list-panel">
                <header>
                  <div>
                    <h2>Directorio</h2>
                    <small>{filteredDemo.length} resultados</small>
                  </div>
                  <span>Última compra</span>
                </header>
                <div className="customer-list">
                  {filteredDemo.map((customer) => (
                    <button
                      type="button"
                      key={customer.id}
                      className={demoSelected?.id === customer.id ? "selected" : ""}
                      onClick={() => setDemoSelected(customer)}
                    >
                      <span className="customer-avatar">{customer.initials}</span>
                      <span className="customer-main">
                        <b>{customer.name}</b>
                        <small>{customer.phone}</small>
                        <em className={`channel-pill ${customer.channel}`}>
                          {channelName(customer.channel)}
                        </em>
                      </span>
                      <span className="customer-sales">
                        <b>{currency(customer.total)}</b>
                        <small>{customer.orders} pedidos</small>
                      </span>
                      <span className="customer-last">
                        <b>{customer.lastPurchase}</b>
                        <small className={customer.status === "Activo" ? "active" : "inactive"}>
                          {customer.status}
                        </small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
                </div>
              </div>
              <DemoCustomerDetail
                customer={demoSelected ?? filteredDemo[0] ?? null}
                onBack={() => setDemoSelected(null)}
              />
            </section>
          </>
        ) : (
          <DemoInvitationsPanel invitations={demoInvites} onNew={() => setInviteOpen(true)} />
        )}

        {inviteOpen && (
          <DemoInvitationModal
            onClose={() => setInviteOpen(false)}
            onCreate={(invite) => {
              setDemoInvites((current) => [invite, ...current]);
              setInviteOpen(false);
              setTab("invitations");
            }}
          />
        )}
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
          <span>Ventas identificadas</span>
          <b>{currency(metrics?.identifiedSales ?? 0)}</b>
          <small>
            Ticket prom. {currency(metrics?.averageTicket ?? 0)} · Cartera{" "}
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
                  <p>No hay clientes con estos filtros.</p>
                  {canEditCustomers && (
                    <button
                      type="button"
                      className="clients-secondary"
                      onClick={() => setCustomerModal({ mode: "create" })}
                    >
                      <Plus /> Registrar primer cliente
                    </button>
                  )}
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
                        <b>{currency(customer.total_purchased)}</b>
                        <small>{customer.orders_count} pedidos</small>
                      </span>
                      <span className="customer-last">
                        <b>{shortDate(customer.last_purchase_at)}</b>
                        <small className={customer.active ? "active" : "inactive"}>
                          {customer.active ? "Activo" : "Inactivo"}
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
              onBack={() => setSelectedId(null)}
              onEdit={() => {
                if (detail) setCustomerModal({ mode: "edit", customer: detail.customer });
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
                  <article key={invite.id}>
                    <div className="invite-recipient">
                      <span>{initialsOf(invite.recipient_name ?? "IN")}</span>
                      <div>
                        <b>{invite.recipient_name ?? "Sin nombre"}</b>
                        <small>{invite.recipient_phone ?? invite.recipient_email ?? "—"}</small>
                      </div>
                    </div>
                    <span className={`channel-pill ${invite.channel}`}>
                      {channelName(invite.channel)}
                    </span>
                    <div className="invite-date">
                      <small>Creada</small>
                      <b>{shortDate(invite.created_at)}</b>
                    </div>
                    <div className="invite-date">
                      <small>Vence</small>
                      <b>{shortDate(invite.expires_at)}</b>
                    </div>
                    <span className={`invite-status ${label.toLowerCase()}`}>{label}</span>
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
                        <Ban />
                        <span>{revokingId === invite.id ? "Revocando…" : "Revocar"}</span>
                      </button>
                    ) : (
                      <span className="invite-no-action">—</span>
                    )}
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
  onBack,
  onEdit,
}: {
  detail: ApiCustomerDetail | null;
  loading: boolean;
  canEdit: boolean;
  onBack: () => void;
  onEdit: () => void;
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
        <span>Valor del cliente</span>
        <b>{currency(stats.totalPurchased)}</b>
        <small>Compras confirmadas acumuladas</small>
      </div>
      <div className="customer-detail-grid">
        <div>
          <span>Pedidos</span>
          <b>{stats.ordersCount}</b>
        </div>
        <div>
          <span>Ticket promedio</span>
          <b>{currency(stats.averageTicket)}</b>
        </div>
        <div>
          <span>Última compra</span>
          <b>{shortDate(stats.lastPurchaseAt)}</b>
        </div>
        <div>
          <span>Saldo por cobrar</span>
          <b className={stats.receivable > 0 ? "warning" : ""}>{currency(stats.receivable)}</b>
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
        {canEdit && (
          <button type="button" onClick={onEdit}>
            Editar
          </button>
        )}
      </section>
      {customer.notes && (
        <section className="customer-notes-box">
          <small>Notas</small>
          <p>{customer.notes}</p>
        </section>
      )}
      <section className="customer-history">
        <div>
          <h3>Compras recientes</h3>
        </div>
        {recentOrders.length === 0 ? (
          <p className="customer-empty-history">Aún no hay pedidos registrados para este cliente.</p>
        ) : (
          recentOrders.map((order) => (
            <div className="customer-order" key={order.id}>
              <span>
                <ShoppingBag />
              </span>
              <div>
                <b>Pedido #{order.order_number}</b>
                <small>
                  {shortDate(order.created_at)} · {order.source}
                </small>
              </div>
              <strong>{currency(order.total)}</strong>
            </div>
          ))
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
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const res = await fetch("/api/admin/invitations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel,
          recipientName: name,
          recipientPhone: phone || undefined,
          recipientEmail: email || undefined,
          expiresInDays: Number(days),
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
            Vigencia del enlace
            <select value={days} onChange={(event) => setDays(event.target.value)}>
              <option value="1">24 horas</option>
              <option value="7">7 días</option>
              <option value="15">15 días</option>
              <option value="30">30 días</option>
            </select>
          </label>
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
                Canal: {channelName(channel)} · Vigencia: {days === "1" ? "24 horas" : `${days} días`}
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
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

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

// Componentes exclusivos del modo demo (cuando Supabase no está configurado)
function DemoCustomerDetail({
  customer,
  onBack,
}: {
  customer: DemoCustomer | null;
  onBack: () => void;
}) {
  if (!customer) {
    return (
      <aside className="customer-detail empty">
        <Users />
        <h2>No hay clientes</h2>
        <p>Cambia los filtros o registra un cliente.</p>
      </aside>
    );
  }
  return (
    <aside className="customer-detail">
      <button type="button" className="customer-mobile-back" onClick={onBack}>
        <ArrowLeft /> Todos los clientes
      </button>
      <header>
        <span className="customer-avatar large">{customer.initials}</span>
        <div>
          <small>Cliente {channelName(customer.channel).toLowerCase()}</small>
          <h2>{customer.name}</h2>
          <p>{customer.phone}</p>
        </div>
        <button type="button" aria-label={`Escribir a ${customer.name}`}>
          <MessageCircle />
        </button>
      </header>
      <div className="customer-value">
        <span>Valor del cliente</span>
        <b>{currency(customer.total)}</b>
        <small>Compras acumuladas (demo)</small>
      </div>
      <div className="customer-detail-grid">
        <div>
          <span>Pedidos</span>
          <b>{customer.orders}</b>
        </div>
        <div>
          <span>Ticket promedio</span>
          <b>{currency(customer.average)}</b>
        </div>
        <div>
          <span>Última compra</span>
          <b>{customer.lastPurchase}</b>
        </div>
        <div>
          <span>Saldo por cobrar</span>
          <b className={customer.receivable ? "warning" : ""}>{currency(customer.receivable)}</b>
        </div>
      </div>
      <section className="customer-access">
        <div>
          <ShieldCheck />
          <span>
            <b>Acceso fijado como {channelName(customer.channel)}</b>
            <small>
              Solo puede ver precios {customer.channel === "retail" ? "al detal" : "mayoristas"}
            </small>
          </span>
        </div>
      </section>
    </aside>
  );
}

function DemoInvitationsPanel({
  invitations,
  onNew,
}: {
  invitations: DemoInvitation[];
  onNew: () => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (invite: DemoInvitation) => {
    await navigator.clipboard?.writeText(invite.link);
    setCopied(invite.id);
    window.setTimeout(() => setCopied(null), 1800);
  };
  return (
    <section className="invitations-panel">
      <header>
        <div>
          <h2>Invitaciones de acceso (demo)</h2>
          <p>Cada enlace fija el tipo de precios que verá el cliente</p>
        </div>
        <button type="button" className="clients-primary" onClick={onNew}>
          <Plus /> Crear invitación
        </button>
      </header>
      <div className="invitation-list">
        {invitations.map((invite) => (
          <article key={invite.id}>
            <div className="invite-recipient">
              <span>{invite.recipient.slice(0, 2).toUpperCase()}</span>
              <div>
                <b>{invite.recipient}</b>
                <small>{invite.phone}</small>
              </div>
            </div>
            <span className={`channel-pill ${invite.channel}`}>{channelName(invite.channel)}</span>
            <div className="invite-date">
              <small>Creada</small>
              <b>{invite.created}</b>
            </div>
            <div className="invite-date">
              <small>Vence</small>
              <b>{invite.expires}</b>
            </div>
            <span className={`invite-status ${invite.status.toLowerCase()}`}>{invite.status}</span>
            <button
              type="button"
              className="copy-invite"
              disabled={invite.status !== "Pendiente"}
              onClick={() => copy(invite)}
            >
              {copied === invite.id ? <Check /> : <Copy />}
              <span>{copied === invite.id ? "Copiado" : "Copiar enlace"}</span>
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

function DemoInvitationModal({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (invite: DemoInvitation) => void;
}) {
  const [channel, setChannel] = useState<Channel>("retail");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [days, setDays] = useState("7");
  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);
  const submit = () => {
    const token = crypto.randomUUID().replaceAll("-", "");
    const expires = new Date();
    expires.setDate(expires.getDate() + Number(days));
    onCreate({
      id: `demo-${Date.now()}`,
      recipient: name,
      phone,
      channel,
      status: "Pendiente",
      created: "Hoy",
      expires: expires.toLocaleDateString("es-CO", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
      link: `${window.location.origin}/invitacion/${token}`,
    });
  };
  return (
    <div className="overlay invite-overlay" onMouseDown={onClose}>
      <section
        className="invitation-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Crear invitación demo"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="invite-modal-head">
          <div>
            <span className="kicker">Modo demo</span>
            <h2>Nueva invitación</h2>
            <p>Simulación local mientras se conecta Supabase.</p>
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
            Vigencia del enlace
            <select value={days} onChange={(event) => setDays(event.target.value)}>
              <option value="1">24 horas</option>
              <option value="7">7 días</option>
              <option value="15">15 días</option>
              <option value="30">30 días</option>
            </select>
          </label>
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="clients-primary"
            disabled={!name.trim() || !phone.trim()}
            onClick={submit}
          >
            Crear invitación <ArrowRight />
          </button>
        </footer>
      </section>
    </div>
  );
}
