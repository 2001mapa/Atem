"use client";

import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  Link2,
  Mail,
  MessageCircle,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  UserRoundPlus,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

type Channel = "retail" | "wholesale";
type ClientTab = "customers" | "invitations";
type InviteStatus = "Pendiente" | "Utilizada" | "Vencida" | "Revocada";

type Customer = {
  id: number;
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

type Invitation = {
  id: number;
  recipient: string;
  phone: string;
  channel: Channel;
  status: InviteStatus;
  created: string;
  expires: string;
  link: string;
};

const customers: Customer[] = [
  { id: 1, initials: "JV", name: "Joyería Valentina", phone: "300 456 7821", channel: "wholesale", orders: 9, total: 4200000, average: 466667, lastPurchase: "28 nov 2026", status: "Activo", receivable: 0 },
  { id: 2, initials: "AL", name: "Accesorios Luna", phone: "315 908 2140", channel: "wholesale", orders: 7, total: 3150000, average: 450000, lastPurchase: "25 nov 2026", status: "Activo", receivable: 850000 },
  { id: 3, initials: "CM", name: "Carolina Mejía", phone: "301 220 4587", channel: "retail", orders: 4, total: 682000, average: 170500, lastPurchase: "24 nov 2026", status: "Activo", receivable: 0 },
  { id: 4, initials: "DM", name: "Distribuciones Mía", phone: "312 884 1920", channel: "wholesale", orders: 6, total: 2480000, average: 413333, lastPurchase: "19 nov 2026", status: "Activo", receivable: 420000 },
  { id: 5, initials: "SP", name: "Sofía Pérez", phone: "300 711 0932", channel: "retail", orders: 3, total: 447000, average: 149000, lastPurchase: "11 nov 2026", status: "Activo", receivable: 0 },
  { id: 6, initials: "BA", name: "Boutique Aurora", phone: "318 440 7510", channel: "wholesale", orders: 4, total: 1350000, average: 337500, lastPurchase: "18 oct 2026", status: "Inactivo", receivable: 0 },
];

const initialInvitations: Invitation[] = [
  { id: 1, recipient: "Mariana López", phone: "300 820 1945", channel: "retail", status: "Pendiente", created: "1 dic 2026", expires: "8 dic 2026", link: "https://atem.vercel.app/invitacion/demo-detal" },
  { id: 2, recipient: "Brillos del Caribe", phone: "315 602 8831", channel: "wholesale", status: "Utilizada", created: "28 nov 2026", expires: "5 dic 2026", link: "https://atem.vercel.app/invitacion/demo-mayor" },
  { id: 3, recipient: "Andrea Gómez", phone: "301 905 6602", channel: "retail", status: "Vencida", created: "20 nov 2026", expires: "27 nov 2026", link: "https://atem.vercel.app/invitacion/demo-vencida" },
];

const currency = (value: number) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(value);
const channelName = (channel: Channel) => channel === "retail" ? "Detal" : "Mayorista";

export default function Clients() {
  const [tab, setTab] = useState<ClientTab>("customers");
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState<"all" | Channel>("all");
  const [selected, setSelected] = useState<Customer | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invitations, setInvitations] = useState(initialInvitations);

  const filtered = useMemo(() => customers.filter((customer) => {
    const matchesQuery = `${customer.name} ${customer.phone}`.toLowerCase().includes(query.toLowerCase());
    return matchesQuery && (channel === "all" || customer.channel === channel);
  }), [channel, query]);

  const wholesaleSales = customers.filter((customer) => customer.channel === "wholesale").reduce((sum, customer) => sum + customer.total, 0);
  const retailSales = customers.filter((customer) => customer.channel === "retail").reduce((sum, customer) => sum + customer.total, 0);

  return <div className="app-page clients-page">
    <header className="clients-heading">
      <div><span className="kicker">Relación comercial</span><h1>Clientes</h1><p>Quién compra, cuánto compra y qué precios puede ver</p></div>
      <button type="button" className="clients-primary" onClick={() => setInviteOpen(true)}><UserRoundPlus/> Nueva invitación</button>
    </header>

    <section className="client-kpis" aria-label="Resumen de clientes">
      <article className="client-kpi primary"><span>Ventas identificadas</span><b>{currency(wholesaleSales + retailSales)}</b><small>13 clientes compraron este mes</small></article>
      <article><span>Clientes activos</span><b>128</b><small>+11 este mes</small></article>
      <article><span>Detal</span><b>83</b><small>{currency(retailSales)} en la muestra</small></article>
      <article><span>Mayoristas</span><b>45</b><small>{currency(wholesaleSales)} en la muestra</small></article>
      <article><span>Recompra</span><b>42%</b><small>+6 puntos vs. octubre</small></article>
    </section>

    <div className="clients-tabs" role="tablist" aria-label="Gestión de clientes">
      <button type="button" role="tab" aria-selected={tab === "customers"} className={tab === "customers" ? "active" : ""} onClick={() => setTab("customers")}><Users/> Clientes</button>
      <button type="button" role="tab" aria-selected={tab === "invitations"} className={tab === "invitations" ? "active" : ""} onClick={() => setTab("invitations")}><Link2/> Invitaciones <span>{invitations.filter((invite) => invite.status === "Pendiente").length}</span></button>
    </div>

    {tab === "customers" ? <>
      <section className="client-toolbar">
        <label><Search/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nombre o teléfono" aria-label="Buscar clientes"/></label>
        <div role="group" aria-label="Filtrar clientes por canal">
          {([ ["all", "Todos"], ["retail", "Detal"], ["wholesale", "Mayoristas"] ] as const).map(([value, label]) => <button type="button" key={value} className={channel === value ? "active" : ""} onClick={() => setChannel(value)}>{label}</button>)}
        </div>
      </section>
      <section className={`clients-workspace ${selected ? "detail-open" : ""}`}>
        <div className="customer-list-panel">
          <header><div><h2>Directorio</h2><small>{filtered.length} resultados</small></div><span>Última compra</span></header>
          <div className="customer-list">{filtered.map((customer) => <button type="button" key={customer.id} className={selected?.id === customer.id ? "selected" : ""} onClick={() => setSelected(customer)}>
            <span className="customer-avatar">{customer.initials}</span>
            <span className="customer-main"><b>{customer.name}</b><small>{customer.phone}</small><em className={`channel-pill ${customer.channel}`}>{channelName(customer.channel)}</em></span>
            <span className="customer-sales"><b>{currency(customer.total)}</b><small>{customer.orders} pedidos</small></span>
            <span className="customer-last"><b>{customer.lastPurchase}</b><small className={customer.status === "Activo" ? "active" : "inactive"}>{customer.status}</small></span>
            <ChevronRight/>
          </button>)}</div>
        </div>
        <CustomerDetail customer={selected ?? filtered[0] ?? null} onBack={() => setSelected(null)} />
      </section>
    </> : <Invitations invitations={invitations} onNew={() => setInviteOpen(true)} />}

    {inviteOpen && <InvitationModal onClose={() => setInviteOpen(false)} onCreate={(invite) => { setInvitations((current) => [invite, ...current]); setInviteOpen(false); setTab("invitations"); }} />}
  </div>;
}

function CustomerDetail({ customer, onBack }: { customer: Customer | null; onBack: () => void }) {
  if (!customer) return <aside className="customer-detail empty"><Users/><h2>No hay clientes</h2><p>Cambia los filtros o registra un cliente.</p></aside>;
  return <aside className="customer-detail">
    <button type="button" className="customer-mobile-back" onClick={onBack}><ArrowLeft/> Todos los clientes</button>
    <header><span className="customer-avatar large">{customer.initials}</span><div><small>Cliente {channelName(customer.channel).toLowerCase()}</small><h2>{customer.name}</h2><p>{customer.phone}</p></div><button type="button" aria-label={`Escribir a ${customer.name}`}><MessageCircle/></button></header>
    <div className="customer-value"><span>Valor del cliente</span><b>{currency(customer.total)}</b><small>Compras acumuladas en el periodo</small></div>
    <div className="customer-detail-grid">
      <div><span>Pedidos</span><b>{customer.orders}</b></div>
      <div><span>Ticket promedio</span><b>{currency(customer.average)}</b></div>
      <div><span>Última compra</span><b>{customer.lastPurchase}</b></div>
      <div><span>Saldo por cobrar</span><b className={customer.receivable ? "warning" : ""}>{currency(customer.receivable)}</b></div>
    </div>
    <section className="customer-access"><div><ShieldCheck/><span><b>Acceso fijado como {channelName(customer.channel)}</b><small>Solo puede ver precios {customer.channel === "retail" ? "al detal" : "mayoristas"}</small></span></div><button type="button">Administrar acceso</button></section>
    <section className="customer-history"><div><h3>Compras recientes</h3><button type="button">Ver historial</button></div>
      {[0, 1, 2].map((index) => <div className="customer-order" key={index}><span><ShoppingBag/></span><div><b>Pedido #10{84 - index}</b><small>{["28 nov", "12 nov", "24 oct"][index]} · {index === 0 ? "Catálogo" : "WhatsApp"}</small></div><strong>{currency(Math.round(customer.average * [1.12, .86, 1.02][index]))}</strong></div>)}
    </section>
  </aside>;
}

function Invitations({ invitations, onNew }: { invitations: Invitation[]; onNew: () => void }) {
  const [copied, setCopied] = useState<number | null>(null);
  const copy = async (invite: Invitation) => {
    await navigator.clipboard?.writeText(invite.link);
    setCopied(invite.id);
    window.setTimeout(() => setCopied(null), 1800);
  };
  return <section className="invitations-panel">
    <header><div><h2>Invitaciones de acceso</h2><p>Cada enlace fija el tipo de precios que verá el cliente</p></div><button type="button" className="clients-primary" onClick={onNew}><Plus/> Crear invitación</button></header>
    <div className="invitation-security"><ShieldCheck/><div><b>El cliente no puede cambiar de canal</b><span>El permiso detal o mayorista viaja protegido dentro de la invitación.</span></div></div>
    <div className="invitation-list">{invitations.map((invite) => <article key={invite.id}>
      <div className="invite-recipient"><span>{invite.recipient.slice(0, 2).toUpperCase()}</span><div><b>{invite.recipient}</b><small>{invite.phone}</small></div></div>
      <span className={`channel-pill ${invite.channel}`}>{channelName(invite.channel)}</span>
      <div className="invite-date"><small>Creada</small><b>{invite.created}</b></div>
      <div className="invite-date"><small>Vence</small><b>{invite.expires}</b></div>
      <span className={`invite-status ${invite.status.toLowerCase()}`}>{invite.status}</span>
      <button type="button" className="copy-invite" disabled={invite.status !== "Pendiente"} onClick={() => copy(invite)}>{copied === invite.id ? <Check/> : <Copy/>}<span>{copied === invite.id ? "Copiado" : "Copiar enlace"}</span></button>
    </article>)}</div>
  </section>;
}

function InvitationModal({ onClose, onCreate }: { onClose: () => void; onCreate: (invite: Invitation) => void }) {
  const [channel, setChannel] = useState<Channel>("retail");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [days, setDays] = useState("7");
  useEffect(() => { document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = ""; }; }, []);
  const submit = () => {
    const token = crypto.randomUUID().replaceAll("-", "");
    const expires = new Date(); expires.setDate(expires.getDate() + Number(days));
    onCreate({ id: Date.now(), recipient: name, phone, channel, status: "Pendiente", created: "Hoy", expires: expires.toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" }), link: `${window.location.origin}/invitacion/${token}` });
  };
  return <div className="overlay invite-overlay" onMouseDown={onClose}><section className="invitation-modal" role="dialog" aria-modal="true" aria-label="Crear invitación de cliente" onMouseDown={(event) => event.stopPropagation()}>
    <div className="invite-modal-head"><div><span className="kicker">Acceso al catálogo</span><h2>Nueva invitación</h2><p>El tipo de cliente quedará fijado en este enlace.</p></div><button type="button" aria-label="Cerrar" onClick={onClose}><X/></button></div>
    <div className="invite-form">
      <fieldset><legend>¿Qué precios podrá ver?</legend><div className="invite-channel-options">
        <button type="button" className={channel === "retail" ? "active" : ""} onClick={() => setChannel("retail")}><span><ShoppingBag/></span><b>Cliente detal</b><small>Precios al público e incentivo de envío</small>{channel === "retail" && <Check/>}</button>
        <button type="button" className={channel === "wholesale" ? "active" : ""} onClick={() => setChannel("wholesale")}><span><Users/></span><b>Cliente mayorista</b><small>Precios mayoristas y escalas por volumen</small>{channel === "wholesale" && <Check/>}</button>
      </div></fieldset>
      <label>Nombre o negocio<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. Joyería Valentina"/></label>
      <label>WhatsApp<input inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="300 000 0000"/></label>
      <label>Vigencia del enlace<select value={days} onChange={(event) => setDays(event.target.value)}><option value="1">24 horas</option><option value="7">7 días</option><option value="15">15 días</option><option value="30">30 días</option></select></label>
      <div className="invite-preview"><Link2/><div><b>Se creará un enlace de un solo uso</b><span>Canal: {channelName(channel)} · Vigencia: {days === "1" ? "24 horas" : `${days} días`}</span></div></div>
    </div>
    <footer><button type="button" onClick={onClose}>Cancelar</button><button type="button" className="clients-primary" disabled={!name.trim() || !phone.trim()} onClick={submit}>Crear invitación <ArrowRight/></button></footer>
  </section></div>;
}
