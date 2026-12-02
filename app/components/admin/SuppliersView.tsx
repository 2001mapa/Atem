"use client";

import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  CreditCard,
  Download,
  HandCoins,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { AdminRole } from "@/lib/auth/admin";

type SupplierAccount = {
  id: number;
  initials: string;
  name: string;
  contact: string;
  phone: string;
  total: number;
  paid: number;
  due: string;
  dueLabel: string;
  limit: number;
  terms: number;
  movements: { type: "payment" | "purchase"; date: string; value: number; note: string }[];
};

const money = (v: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(v);

const initialSuppliers: SupplierAccount[] = [
  {
    id: 1,
    initials: "OM",
    name: "Oro Laminado Medellín",
    contact: "Andrés M.",
    phone: "300 456 7890",
    total: 4200000,
    paid: 2700000,
    due: "08 dic 2026",
    dueLabel: "Vence en 7 días",
    limit: 8000000,
    terms: 30,
    movements: [
      { type: "payment", date: "25 nov", value: 700000, note: "Transferencia" },
      { type: "payment", date: "12 nov", value: 2000000, note: "Transferencia" },
      { type: "purchase", date: "02 nov", value: 4200000, note: "Pedido #AM-184" },
    ],
  },
  {
    id: 2,
    initials: "IC",
    name: "Insumos del Caribe",
    contact: "Laura P.",
    phone: "315 220 1842",
    total: 2850000,
    paid: 1000000,
    due: "18 dic 2026",
    dueLabel: "Vence en 17 días",
    limit: 5000000,
    terms: 30,
    movements: [
      { type: "payment", date: "20 nov", value: 1000000, note: "Transferencia" },
      { type: "purchase", date: "18 nov", value: 2850000, note: "Pedido #IC-092" },
    ],
  },
  {
    id: 3,
    initials: "EB",
    name: "Empaques Bonitos",
    contact: "Camila R.",
    phone: "302 118 4490",
    total: 960000,
    paid: 960000,
    due: "05 dic 2026",
    dueLabel: "Pagado",
    limit: 2000000,
    terms: 15,
    movements: [
      { type: "payment", date: "28 nov", value: 960000, note: "Pago completo" },
      { type: "purchase", date: "20 nov", value: 960000, note: "Pedido #EB-031" },
    ],
  },
];

export default function SuppliersView({ role = "owner" }: { role?: AdminRole }) {
  const [suppliers, setSuppliers] = useState(initialSuppliers);
  const [selectedId, setSelectedId] = useState(1);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [payment, setPayment] = useState("500000");
  const [notice, setNotice] = useState("");
  const canWrite = role !== "viewer";

  const selected = suppliers.find((s) => s.id === selectedId) ?? suppliers[0];
  const pending = (s: SupplierAccount) => Math.max(0, s.total - s.paid);
  const totalPending = suppliers.reduce((sum, s) => sum + pending(s), 0);
  const active = suppliers.filter((s) => pending(s) > 0).length;
  const next = suppliers.filter((s) => pending(s) > 0)[0];

  const registerPayment = () => {
    const amount = Math.min(Number(payment || 0), pending(selected));
    setSuppliers((list) =>
      list.map((s) =>
        s.id === selected.id
          ? {
              ...s,
              paid: s.paid + amount,
              movements: [
                { type: "payment", date: "01 dic", value: amount, note: "Abono registrado" },
                ...s.movements,
              ],
            }
          : s
      )
    );
    setPayOpen(false);
    setNotice(`Abono aplicado a ${selected.name}`);
    window.setTimeout(() => setNotice(""), 3500);
  };

  const addSupplier = (
    name: string,
    contact: string,
    phone: string,
    limit: number,
    terms: number
  ) => {
    const id = Math.max(...suppliers.map((s) => s.id)) + 1;
    const initials = name
      .split(" ")
      .slice(0, 2)
      .map((x) => x[0])
      .join("")
      .toUpperCase();
    setSuppliers([
      ...suppliers,
      {
        id,
        initials,
        name,
        contact,
        phone,
        total: 0,
        paid: 0,
        due: "Sin vencimiento",
        dueLabel: "Sin deuda",
        limit,
        terms,
        movements: [],
      },
    ]);
    setSelectedId(id);
    setAddOpen(false);
    setNotice("Proveedor creado; ya puedes registrar compras y pagos");
    window.setTimeout(() => setNotice(""), 3500);
  };

  useEffect(() => {
    if (!payOpen && !addOpen) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
    };
  }, [payOpen, addOpen]);

  return (
    <div className={`app-page suppliers-v2 ${mobileDetailOpen ? "mobile-detail-open" : ""}`}>
      <div className="page-heading">
        <div>
          <span className="kicker">Cuentas por pagar</span>
          <h1>Control de proveedores</h1>
          <p>Selecciona un proveedor para consultar su saldo o registrar un abono</p>
        </div>
        <div className="page-actions">
          <button type="button">
            <Download /> Exportar
          </button>
          {canWrite && (
            <button type="button" className="dark" onClick={() => setAddOpen(true)}>
              <Plus /> Nuevo proveedor
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="success-toast">
          <Check />
          {notice}
        </div>
      )}

      <div className="portfolio-summary">
        <div>
          <span>Deuda total pendiente</span>
          <b>{money(totalPending)}</b>
          <small>Distribuida entre {active} proveedores</small>
        </div>
        <div>
          <span>Próximo pago</span>
          <b>{next?.due}</b>
          <small>
            {next?.name} · {money(next ? pending(next) : 0)}
          </small>
        </div>
        <div>
          <span>Cupo disponible total</span>
          <b>{money(suppliers.reduce((sum, s) => sum + s.limit - pending(s), 0))}</b>
          <small>Capacidad estimada de compra</small>
        </div>
      </div>

      <section className="mobile-supplier-summary" aria-label="Resumen de cuentas por pagar">
        <span className="mobile-summary-kicker">Cuentas por pagar</span>
        <strong className="mobile-summary-total">{money(totalPending)}</strong>
        <div className="mobile-summary-meta">
          <div>
            <span>Próximo vencimiento</span>
            <b>{next ? next.due : "Sin pendientes"}</b>
          </div>
          <div>
            <span>Proveedores con saldo</span>
            <b>
              {active} {active === 1 ? "proveedor" : "proveedores"}
            </b>
          </div>
        </div>
      </section>

      <div className="supplier-workspace">
        <aside className="supplier-master">
          <header>
            <div>
              <h2>Proveedores</h2>
              <small>{suppliers.length} registrados</small>
            </div>
            <button type="button" aria-label="Buscar proveedor">
              <Search />
            </button>
          </header>
          <div className="supplier-master-list">
            {suppliers.map((s) => {
              const balance = pending(s);
              const pct = s.total ? Math.round((s.paid / s.total) * 100) : 0;
              const tone = balance === 0 ? "paid" : s.dueLabel.includes("7") ? "urgent" : "soon";
              return (
                <button
                  type="button"
                  key={s.id}
                  className={selected.id === s.id ? "selected" : ""}
                  onClick={() => {
                    setSelectedId(s.id);
                    setMobileDetailOpen(true);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  <span className="supplier-initials">{s.initials}</span>
                  <div className="supplier-card-body">
                    <div className="supplier-card-top">
                      <b>{s.name}</b>
                      <ChevronRight className="supplier-chevron" aria-hidden="true" />
                    </div>
                    <div className="supplier-card-balance">
                      <span className="supplier-balance-label">Saldo pendiente</span>
                      <strong className="supplier-balance-amount">{money(balance)}</strong>
                    </div>
                    <small className="desktop-balance-copy">
                      {balance ? `Saldo ${money(balance)}` : "Sin saldo pendiente"}
                    </small>
                    {s.total > 0 && (
                      <span className={`supplier-progress-track ${balance === 0 ? "is-paid" : ""}`}>
                        <i style={{ width: `${pct}%` }} />
                      </span>
                    )}
                  </div>
                  {balance > 0 ? (
                    <em className={tone}>{s.dueLabel}</em>
                  ) : (
                    <em className="paid">{s.dueLabel === "Sin deuda" ? "Sin deuda" : "Pagado"}</em>
                  )}
                </button>
              );
            })}
          </div>
          {canWrite && (
            <button
              type="button"
              className="add-supplier-inline"
              onClick={() => setAddOpen(true)}
            >
              <Plus /> Agregar proveedor
            </button>
          )}
        </aside>

        <section className="supplier-focus">
          <button
            type="button"
            className="mobile-back-btn"
            onClick={() => {
              setMobileDetailOpen(false);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <ArrowLeft /> Todos los proveedores
          </button>
          <div className="focus-header">
            <div className="focus-identity">
              <span>{selected.initials}</span>
              <div>
                <small>Proveedor seleccionado</small>
                <h2>{selected.name}</h2>
                <p>
                  {selected.contact} · {selected.phone}
                </p>
              </div>
            </div>
            {canWrite && (
              <button
                type="button"
                className="pay-selected"
                onClick={() => setPayOpen(true)}
                disabled={!pending(selected)}
              >
                <HandCoins /> {pending(selected) ? "Registrar abono" : "Cuenta pagada"}
              </button>
            )}
          </div>
          <div className="focus-balance">
            <div className="main-balance">
              <span className="desktop-only-copy">Le debes actualmente</span>
              <span className="mobile-only-copy">Saldo pendiente</span>
              <b>{money(pending(selected))}</b>
              <small>De una deuda original de {money(selected.total)}</small>
            </div>
            <div>
              <span>Ya pagaste</span>
              <b>{money(selected.paid)}</b>
              <small>
                {selected.total ? Math.round((selected.paid / selected.total) * 100) : 0}% completado
              </small>
            </div>
            <div>
              <span>Fecha límite</span>
              <b>{selected.due}</b>
              <small
                className={
                  pending(selected)
                    ? selected.dueLabel.includes("7")
                      ? "due-warning"
                      : "due-soon"
                    : "due-paid"
                }
              >
                {selected.dueLabel}
              </small>
            </div>
          </div>
          <div className="focus-progress">
            <div>
              <span>Progreso de pago</span>
              <b>{selected.total ? Math.round((selected.paid / selected.total) * 100) : 0}%</b>
            </div>
            <span>
              <i
                style={{
                  width: `${selected.total ? Math.round((selected.paid / selected.total) * 100) : 0}%`,
                }}
              />
            </span>
          </div>
          <div className="focus-lower">
            <div className="account-control">
              <h3>Control de la cuenta</h3>
              <div>
                <span>
                  Cupo autorizado <b>{money(selected.limit)}</b>
                </span>
                <span>
                  Cupo disponible <b>{money(selected.limit - pending(selected))}</b>
                </span>
                <span>
                  Plazo acordado <b>{selected.terms} días</b>
                </span>
              </div>
            </div>
            <div className="supplier-movements">
              <div>
                <h3>Últimos movimientos</h3>
                <button type="button">Ver todos</button>
              </div>
              {selected.movements.length ? (
                selected.movements.slice(0, 4).map((m, i) => (
                  <div className="supplier-movement" key={`${m.date}-${i}`}>
                    <span className={m.type === "payment" ? "payment" : "purchase"}>
                      {m.type === "payment" ? <ArrowUpRight /> : <CreditCard />}
                    </span>
                    <div>
                      <b>{m.type === "payment" ? "Abono registrado" : "Compra a crédito"}</b>
                      <small>
                        {m.date} · {m.note}
                      </small>
                    </div>
                    <strong className={m.type === "payment" ? "payment-text" : ""}>
                      {m.type === "payment" ? "−" : "+"}
                      {money(m.value)}
                    </strong>
                  </div>
                ))
              ) : (
                <div className="empty-movements">
                  <CreditCard />
                  <span>Aún no hay movimientos</span>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {payOpen && canWrite && (
        <SupplierPaymentModal
          supplier={selected}
          payment={payment}
          setPayment={setPayment}
          balance={pending(selected)}
          onClose={() => setPayOpen(false)}
          onConfirm={registerPayment}
        />
      )}
      {addOpen && canWrite && (
        <AddSupplierModal onClose={() => setAddOpen(false)} onAdd={addSupplier} />
      )}
    </div>
  );
}

function SupplierPaymentModal({
  supplier,
  payment,
  setPayment,
  balance,
  onClose,
  onConfirm,
}: {
  supplier: SupplierAccount;
  payment: string;
  setPayment: (v: string) => void;
  balance: number;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="payment-modal supplier-payment-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Registrar abono a ${supplier.name}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="sheet-handle" aria-hidden="true">
          <span />
        </div>
        <button type="button" className="close" aria-label="Cerrar" onClick={onClose}>
          <X />
        </button>
        <div className="paying-to">
          <span>{supplier.initials}</span>
          <div>
            <small>Abono para</small>
            <b>{supplier.name}</b>
            <em>Saldo actual {money(balance)}</em>
          </div>
        </div>
        <label>Valor a abonar</label>
        <div className="money-input">
          <span>$</span>
          <input
            autoFocus
            inputMode="numeric"
            value={Number(payment).toLocaleString("es-CO")}
            onChange={(e) => setPayment(e.target.value.replace(/\D/g, ""))}
          />
          <b>COP</b>
        </div>
        <div className="after-balance">
          <span>Saldo resultante</span>
          <b>{money(Math.max(0, balance - Number(payment || 0)))}</b>
        </div>
        <div className="payment-warning">
          <Check /> Verifica el proveedor antes de confirmar
        </div>
        <button
          type="button"
          className="confirm"
          disabled={!Number(payment) || Number(payment) > balance}
          onClick={onConfirm}
        >
          Confirmar abono a {supplier.name}
        </button>
      </div>
    </div>
  );
}

function AddSupplierModal({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (name: string, contact: string, phone: string, limit: number, terms: number) => void;
}) {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [limit, setLimit] = useState("5000000");
  const [terms, setTerms] = useState("30");

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="add-supplier-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Registrar proveedor"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-sheet-head">
          <button type="button" className="close" aria-label="Cerrar" onClick={onClose}>
            <X />
          </button>
          <span className="modal-kicker">Nuevo proveedor</span>
          <h2>Registrar proveedor</h2>
          <p>Guarda sus condiciones comerciales antes de registrar compras</p>
        </div>
        <div className="modal-sheet-body">
          <div className="supplier-form">
            <label>
              Nombre comercial
              <input
                autoFocus
                placeholder="Ej. Importaciones del Valle"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div>
              <label>
                Persona de contacto
                <input
                  placeholder="Nombre completo"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                />
              </label>
              <label>
                Teléfono
                <input
                  inputMode="tel"
                  placeholder="300 000 0000"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
            </div>
            <div>
              <label>
                Cupo acordado
                <input
                  inputMode="numeric"
                  value={Number(limit).toLocaleString("es-CO")}
                  onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))}
                />
              </label>
              <label>
                Plazo de pago
                <select value={terms} onChange={(e) => setTerms(e.target.value)}>
                  <option value="8">8 días</option>
                  <option value="15">15 días</option>
                  <option value="30">30 días</option>
                  <option value="45">45 días</option>
                </select>
              </label>
            </div>
          </div>
        </div>
        <footer>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="primary-action"
            disabled={!name || !contact}
            onClick={() => onAdd(name, contact, phone, Number(limit), Number(terms))}
          >
            Crear proveedor
          </button>
        </footer>
      </div>
    </div>
  );
}
