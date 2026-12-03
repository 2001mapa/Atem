"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calendar,
  Package,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import type {
  IntelligencePayload,
  IntelligencePeriodPreset,
  TimeSeriesPoint,
} from "@/lib/intelligence/metrics";

type MobileSectionTab = "sales" | "customers" | "inventory" | "suppliers";

const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(Number.isFinite(value) ? value : 0);

const formatDateShort = (iso: string | null) => {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Intl.DateTimeFormat("es-CO", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(ms));
};

const formatTimeShort = (iso: string | null) => {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("es-CO", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(ms));
};

const PERIOD_OPTIONS: Array<{ id: IntelligencePeriodPreset; label: string }> = [
  { id: "this_month", label: "Este mes" },
  { id: "last_month", label: "Mes anterior" },
  { id: "last_30_days", label: "Últimos 30 días" },
  { id: "custom", label: "Personalizado" },
];

const ERROR_MESSAGES: Record<string, string> = {
  INVALID_PERIOD: "El periodo seleccionado no es válido.",
  INVALID_DATE_RANGE: "Verifica que la fecha inicial sea anterior o igual a la fecha final.",
  DATE_RANGE_TOO_LARGE: "El rango personalizado no puede superar 366 días.",
  INTELLIGENCE_FETCH_FAILED: "No pudimos consultar los indicadores financieros.",
  SUPABASE_NOT_CONFIGURED: "El servicio de base de datos no está disponible.",
};

function SalesSeriesChart({
  points,
  granularity,
}: {
  points: TimeSeriesPoint[];
  granularity: "day" | "week";
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const maxTotal = points.reduce((m, p) => Math.max(m, p.total), 0);

  if (points.length === 0 || maxTotal <= 0) {
    return (
      <div className="intel-chart-empty">
        <BarChart3 aria-hidden="true" />
        <p>Sin ventas confirmadas en este periodo.</p>
      </div>
    );
  }

  const activePoint = activeIndex !== null ? points[activeIndex] ?? null : null;
  const viewW = 760;
  const viewH = 220;
  const padLeft = 10;
  const padRight = 10;
  const padTop = 18;
  const padBottom = 34;
  const plotW = viewW - padLeft - padRight;
  const plotH = viewH - padTop - padBottom;
  const slotW = plotW / points.length;
  const barW = Math.max(6, Math.min(30, slotW * 0.62));
  const labelEvery = Math.max(1, Math.ceil(points.length / 8));

  return (
    <div className="intel-chart-wrap">
      <div className="intel-chart-top">
        <div className="intel-chart-legend" aria-label="Leyenda de la gráfica">
          <span>
            <i className="dot-retail" /> Detal
          </span>
          <span>
            <i className="dot-wholesale" /> Mayorista
          </span>
          <small>{granularity === "week" ? "Agrupado por semana" : "Agrupado por día"}</small>
        </div>
        <div className="intel-chart-tooltip" role="status" aria-live="polite">
          {activePoint ? (
            <>
              <b>{activePoint.label}</b> · Total <strong>{money(activePoint.total)}</strong>{" "}
              <span>
                (Detal {money(activePoint.retail)} · Mayorista {money(activePoint.wholesale)})
              </span>
            </>
          ) : (
            <span>Toca o pasa el cursor sobre una barra para ver el detalle.</span>
          )}
        </div>
      </div>

      <svg
        className="intel-chart-svg"
        viewBox={`0 0 ${viewW} ${viewH}`}
        role="img"
        aria-label="Serie temporal de ventas confirmadas Detal y Mayorista"
      >
        {/* Subtle gridlines */}
        {[0, 0.5, 1].map((ratio) => {
          const y = padTop + plotH * (1 - ratio);
          return (
            <line
              key={ratio}
              x1={padLeft}
              x2={viewW - padRight}
              y1={y}
              y2={y}
              stroke="#e6dfd2"
              strokeWidth="1"
              strokeDasharray={ratio === 0 ? undefined : "3 4"}
            />
          );
        })}

        {points.map((pt, idx) => {
          const cx = padLeft + idx * slotW + slotW / 2;
          const x = cx - barW / 2;
          const totalH = maxTotal > 0 ? (pt.total / maxTotal) * plotH : 0;
          const retailH = maxTotal > 0 ? (pt.retail / maxTotal) * plotH : 0;
          const wholesaleH = maxTotal > 0 ? (pt.wholesale / maxTotal) * plotH : 0;
          const yRetail = padTop + plotH - retailH;
          const yWholesale = yRetail - wholesaleH;
          const isActive = activeIndex === idx;
          const showLabel = idx % labelEvery === 0 || idx === points.length - 1;

          return (
            <g
              key={pt.key}
              tabIndex={0}
              role="button"
              aria-label={`${pt.label}: Total ${money(pt.total)}, Detal ${money(pt.retail)}, Mayorista ${money(pt.wholesale)}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onMouseLeave={() => setActiveIndex(null)}
              onFocus={() => setActiveIndex(idx)}
              onBlur={() => setActiveIndex(null)}
              onClick={() => setActiveIndex(isActive ? null : idx)}
              style={{ cursor: "pointer", outline: "none" }}
            >
              {/* Invisible hit target */}
              <rect
                x={padLeft + idx * slotW}
                y={padTop}
                width={slotW}
                height={plotH}
                fill={isActive ? "rgba(146,111,32,0.08)" : "transparent"}
                rx={4}
              />
              {totalH > 0 ? (
                <>
                  {retailH > 0 && (
                    <rect
                      x={x}
                      y={yRetail}
                      width={barW}
                      height={Math.max(2, retailH)}
                      fill="#151411"
                      rx={wholesaleH > 0 ? 0 : 3}
                    />
                  )}
                  {wholesaleH > 0 && (
                    <rect
                      x={x}
                      y={yWholesale}
                      width={barW}
                      height={Math.max(2, wholesaleH)}
                      fill="#b8933b"
                      rx={3}
                    />
                  )}
                </>
              ) : (
                <rect
                  x={x}
                  y={padTop + plotH - 2}
                  width={barW}
                  height={2}
                  fill="#ded7ca"
                  rx={1}
                />
              )}

              {showLabel && (
                <text
                  x={cx}
                  y={viewH - 10}
                  textAnchor="middle"
                  fontSize="11"
                  fill={isActive ? "#151411" : "#7a7368"}
                  fontWeight={isActive ? "600" : "400"}
                >
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function IntelligenceView({
  role: _role,
}: {
  role: "owner" | "admin" | "operator" | "viewer";
}) {
  const [period, setPeriod] = useState<IntelligencePeriodPreset>("this_month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [appliedCustom, setAppliedCustom] = useState<{ from: string; to: string } | null>(null);

  const [data, setData] = useState<IntelligencePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileSectionTab>("sales");
  const hasDataRef = useRef(false);

  const fetchIntelligence = useCallback(
    async (
      targetPeriod: IntelligencePeriodPreset,
      customRange: { from: string; to: string } | null,
      options?: { silent?: boolean }
    ) => {
      const silent = options?.silent ?? false;
      if (!hasDataRef.current && !silent) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setErrorMsg(null);

      try {
        const params = new URLSearchParams({ period: targetPeriod });
        if (targetPeriod === "custom" && customRange) {
          params.set("from", customRange.from);
          params.set("to", customRange.to);
        }

        const res = await fetch(`/api/admin/intelligence?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const code = typeof json.error === "string" ? json.error : "";
          setErrorMsg(ERROR_MESSAGES[code] ?? "No pudimos cargar los datos de Inteligencia.");
          return;
        }

        setData(json as IntelligencePayload);
        hasDataRef.current = true;
      } catch {
        setErrorMsg("Error de conexión al consultar Inteligencia.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    if (period === "custom") {
      if (appliedCustom) {
        void fetchIntelligence("custom", appliedCustom);
      }
      return;
    }
    void fetchIntelligence(period, null);
  }, [period, appliedCustom, fetchIntelligence]);

  const handleApplyCustom = (event: React.FormEvent) => {
    event.preventDefault();
    if (!customFrom || !customTo) {
      setErrorMsg("Selecciona las fechas Desde y Hasta.");
      return;
    }
    if (customFrom > customTo) {
      setErrorMsg("La fecha inicial no puede ser posterior a la fecha final.");
      return;
    }
    setAppliedCustom({ from: customFrom, to: customTo });
  };

  return (
    <div className="app-page intel-page">
      {/* Encabezado compacto */}
      <header className="intel-header">
        <div>
          <span className="kicker">Inteligencia financiera</span>
          <h1>Resumen del negocio</h1>
          {data && (
            <p className="intel-period-subtitle">
              <Calendar aria-hidden="true" />
              <span>
                {data.period.fromDate} a {data.period.toDate} (America/Bogota) · Actualizado{" "}
                {formatTimeShort(data.generatedAt)}
              </span>
            </p>
          )}
        </div>
        <div className="intel-header-actions">
          <button
            type="button"
            className="admin-provisional-btn secondary"
            disabled={loading || refreshing}
            onClick={() =>
              void fetchIntelligence(period, period === "custom" ? appliedCustom : null, {
                silent: true,
              })
            }
          >
            <RefreshCw className={refreshing ? "spin" : ""} aria-hidden="true" />
            <span>{refreshing ? "Actualizando…" : "Actualizar"}</span>
          </button>
        </div>
      </header>

      {/* Selector de periodo */}
      <section className="intel-period-bar" aria-label="Selector de periodo">
        <div className="intel-period-pills" role="tablist" aria-label="Periodos rápidos">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={period === opt.id}
              className={`intel-period-pill ${period === opt.id ? "active" : ""}`}
              onClick={() => {
                setErrorMsg(null);
                setPeriod(opt.id);
                if (opt.id === "custom" && !customFrom && data) {
                  setCustomFrom(data.period.fromDate);
                  setCustomTo(data.period.toDate);
                }
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {period === "custom" && (
          <form className="intel-custom-form" onSubmit={handleApplyCustom}>
            <label>
              <span>Desde</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                required
              />
            </label>
            <label>
              <span>Hasta</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                required
              />
            </label>
            <button type="submit" className="admin-provisional-btn primary" disabled={refreshing}>
              Aplicar
            </button>
          </form>
        )}
      </section>

      {errorMsg && (
        <div className="intel-error-bar" role="alert">
          <div>
            <AlertTriangle aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            className="admin-provisional-btn secondary"
            onClick={() =>
              void fetchIntelligence(period, period === "custom" ? appliedCustom : null)
            }
          >
            Reintentar
          </button>
        </div>
      )}

      {loading && !data ? (
        <section className="admin-provisional-empty">
          <p>Calculando indicadores reales desde Supabase…</p>
        </section>
      ) : data ? (
        <>
          {/* A. Tarjeta principal + B. Tarjetas secundarias */}
          <section className="intel-kpi-grid" aria-label="Métricas principales">
            <article className="intel-kpi-card is-primary">
              <div className="intel-kpi-top">
                <span>Ventas confirmadas</span>
                {data.sales.variationPercent !== null ? (
                  <em
                    className={`intel-delta ${data.sales.variationPercent >= 0 ? "is-up" : "is-down"}`}
                  >
                    {data.sales.variationPercent >= 0 ? (
                      <TrendingUp aria-hidden="true" />
                    ) : (
                      <TrendingDown aria-hidden="true" />
                    )}
                    {data.sales.variationPercent >= 0 ? "+" : ""}
                    {data.sales.variationPercent}%
                  </em>
                ) : (
                  <em className="intel-delta is-neutral">Sin base previa</em>
                )}
              </div>
              <b>{money(data.sales.confirmedTotal)}</b>
              <small>
                {data.sales.confirmedOrdersCount}{" "}
                {data.sales.confirmedOrdersCount === 1 ? "pedido confirmado" : "pedidos confirmados"}{" "}
                · Detal {money(data.sales.retailTotal)} · Mayorista{" "}
                {money(data.sales.wholesaleTotal)}
              </small>
            </article>

            <article className="intel-kpi-card">
              <span>Cobro neto de clientes</span>
              <b className="is-ok-text">{money(data.cashflow.customerNetCollected)}</b>
              <small>
                Bruto {money(data.cashflow.customerGrossInflow)} − Reembolsos{" "}
                {money(data.cashflow.customerRefunds)}
              </small>
            </article>

            <article className="intel-kpi-card">
              <span>Pedidos pendientes</span>
              <b>{money(data.pendingOrders.total)}</b>
              <small>
                {data.pendingOrders.count} abiertos · Detal {data.pendingOrders.retailCount} ·
                Mayorista {data.pendingOrders.wholesaleCount}
              </small>
            </article>

            <article className="intel-kpi-card">
              <span>Pago neto a proveedores</span>
              <b>{money(data.cashflow.supplierNetPaid)}</b>
              <small>
                Bruto {money(data.cashflow.supplierGrossOutflow)} − Reversiones{" "}
                {money(data.cashflow.supplierReversals)}
              </small>
            </article>

            <article className="intel-kpi-card">
              <span>Flujo neto registrado</span>
              <b className={data.cashflow.registeredNetFlow < 0 ? "is-danger-text" : "is-ok-text"}>
                {money(data.cashflow.registeredNetFlow)}
              </b>
              <small>
                {data.cashflow.hasOperatingExpensesModule
                  ? `Incluye gastos operativos (${money(data.cashflow.operatingExpenses)})`
                  : "Gastos operativos: Sin registros / módulo pendiente"}
              </small>
            </article>

            <article className="intel-kpi-card">
              <span>Reembolsos a clientes</span>
              <b className={data.cashflow.customerRefunds > 0 ? "is-danger-text" : ""}>
                {money(data.cashflow.customerRefunds)}
              </b>
              <small>Devoluciones sobre pagos de clientes</small>
            </article>
          </section>

          {/* Tabs de sección visibles en móvil para evitar columna interminable */}
          <nav className="intel-mobile-tabs" aria-label="Secciones de Inteligencia">
            {(
              [
                ["sales", "Ventas"],
                ["customers", "Clientes"],
                ["inventory", "Inventario"],
                ["suppliers", "Proveedores"],
              ] as Array<[MobileSectionTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`intel-mobile-tab ${mobileTab === id ? "active" : ""}`}
                onClick={() => setMobileTab(id)}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* SECCIÓN VENTAS Y FLUJO */}
          <div className={`intel-section-group ${mobileTab === "sales" ? "is-mobile-active" : ""}`}>
            <section className="intel-card" aria-label="Tendencia de ventas confirmadas">
              <div className="intel-card-head">
                <h2>Ventas confirmadas en el periodo</h2>
                {data.sales.grossMargin.available && data.sales.grossMargin.amount !== null ? (
                  <span className="intel-margin-pill">
                    Margen bruto antes de gastos: {money(data.sales.grossMargin.amount)} (
                    {data.sales.grossMargin.percent}%)
                  </span>
                ) : (
                  <span className="intel-margin-pill is-muted">
                    Margen bruto antes de gastos: No disponible con los datos actuales
                  </span>
                )}
              </div>
              {data.sales.grossMargin.available &&
                data.sales.grossMargin.historicalCostTotal !== null && (
                  <div className="intel-margin-breakdown">
                    <div>
                      <span>Venta de productos</span>
                      <b>{money(data.sales.grossMargin.productsSalesTotal)}</b>
                    </div>
                    <div>
                      <span>Envío cobrado</span>
                      <b>{money(data.sales.grossMargin.shippingCollectedTotal)}</b>
                    </div>
                    <div>
                      <span>Costo histórico de mercancía</span>
                      <b>−{money(data.sales.grossMargin.historicalCostTotal)}</b>
                    </div>
                    <small>No incluye gastos operativos ni costo real de envío.</small>
                  </div>
                )}
              <SalesSeriesChart points={data.chart.points} granularity={data.chart.granularity} />
            </section>

            {/* Distribución por canal + Flujo financiero lado a lado */}
            <div className="intel-two-col">
              <section className="intel-card" aria-label="Distribución por canal">
                <div className="intel-card-head">
                  <h2>Distribución por canal</h2>
                  <small>Solo ventas confirmadas</small>
                </div>
                {data.sales.confirmedTotal <= 0 ? (
                  <p className="intel-empty-note">Sin ventas confirmadas para comparar canales.</p>
                ) : (
                  <div className="intel-channel-bars">
                    <div className="intel-channel-row">
                      <div>
                        <span>Detal</span>
                        <b>
                          {money(data.sales.channelDistribution.retailAmount)} (
                          {data.sales.channelDistribution.retailPercent}%)
                        </b>
                      </div>
                      <div className="intel-bar-track">
                        <div
                          className="intel-bar-fill is-retail"
                          style={{ width: `${data.sales.channelDistribution.retailPercent}%` }}
                        />
                      </div>
                    </div>
                    <div className="intel-channel-row">
                      <div>
                        <span>Mayorista</span>
                        <b>
                          {money(data.sales.channelDistribution.wholesaleAmount)} (
                          {data.sales.channelDistribution.wholesalePercent}%)
                        </b>
                      </div>
                      <div className="intel-bar-track">
                        <div
                          className="intel-bar-fill is-wholesale"
                          style={{ width: `${data.sales.channelDistribution.wholesalePercent}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="intel-status-strip" aria-label="Estado de pedidos del periodo">
                  <h3>Estado de pedidos del periodo</h3>
                  <div className="intel-status-chips">
                    <span>Pendientes: <b>{data.orderStatuses.pending_confirmation}</b></span>
                    <span>Confirmados: <b>{data.orderStatuses.confirmed}</b></span>
                    <span>Preparación: <b>{data.orderStatuses.preparing}</b></span>
                    <span>Listos: <b>{data.orderStatuses.ready}</b></span>
                    <span>Entregados: <b>{data.orderStatuses.delivered}</b></span>
                    <span>Cancelados: <b>{data.orderStatuses.cancelled}</b></span>
                    <span>Expirados: <b>{data.orderStatuses.expired}</b></span>
                  </div>
                </div>
              </section>

              <section className="intel-card" aria-label="Flujo financiero registrado">
                <div className="intel-card-head">
                  <h2>Flujo financiero del periodo</h2>
                  <small>Movimientos reales</small>
                </div>
                <dl className="intel-flow-list">
                  <div>
                    <dt>Dinero recibido de clientes (bruto)</dt>
                    <dd className="is-ok-text">+{money(data.cashflow.customerGrossInflow)}</dd>
                  </div>
                  <div>
                    <dt>Reembolsos a clientes</dt>
                    <dd className="is-danger-text">−{money(data.cashflow.customerRefunds)}</dd>
                  </div>
                  <div className="is-subtotal">
                    <dt>Cobro neto de clientes</dt>
                    <dd>{money(data.cashflow.customerNetCollected)}</dd>
                  </div>
                  <div>
                    <dt>Pagos a proveedores (bruto)</dt>
                    <dd className="is-danger-text">−{money(data.cashflow.supplierGrossOutflow)}</dd>
                  </div>
                  <div>
                    <dt>Reversiones de pagos a proveedores</dt>
                    <dd className="is-ok-text">+{money(data.cashflow.supplierReversals)}</dd>
                  </div>
                  <div className="is-subtotal">
                    <dt>Pago neto a proveedores</dt>
                    <dd>{money(data.cashflow.supplierNetPaid)}</dd>
                  </div>
                  <div>
                    <dt>Gastos operativos</dt>
                    <dd>
                      {data.cashflow.hasOperatingExpensesModule
                        ? `−${money(data.cashflow.operatingExpenses)}`
                        : "Sin registros / módulo pendiente"}
                    </dd>
                  </div>
                  <div className="is-total">
                    <dt>Flujo neto registrado</dt>
                    <dd
                      className={
                        data.cashflow.registeredNetFlow < 0 ? "is-danger-text" : "is-ok-text"
                      }
                    >
                      {money(data.cashflow.registeredNetFlow)}
                    </dd>
                  </div>
                </dl>
              </section>
            </div>

            {/* Cuentas financieras */}
            <section className="intel-card" aria-label="Flujo por cuenta financiera">
              <div className="intel-card-head">
                <h2>
                  <Wallet aria-hidden="true" /> Flujo neto registrado por cuenta
                </h2>
                <small>Flujo del periodo; no representa saldo bancario conciliado.</small>
              </div>
              {data.accounts.length === 0 ? (
                <p className="intel-empty-note">No hay cuentas financieras activas.</p>
              ) : (
                <div className="intel-accounts-grid">
                  {data.accounts.map((acc) => (
                    <article key={acc.id} className="intel-account-tile">
                      <strong>{acc.name}</strong>
                      <div className="intel-account-nums">
                        <span className="is-ok-text">
                          <ArrowDownLeft aria-hidden="true" /> {money(acc.inflows)}
                        </span>
                        <span className="is-danger-text">
                          <ArrowUpRight aria-hidden="true" /> {money(acc.outflows)}
                        </span>
                      </div>
                      <b className={acc.registeredNetFlow < 0 ? "is-danger-text" : "is-ok-text"}>
                        Neto: {money(acc.registeredNetFlow)}
                      </b>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* SECCIÓN CLIENTES / INVENTARIO / PROVEEDORES */}
          <div className="intel-three-col">
            {/* Clientes */}
            <section
              className={`intel-card intel-section-group ${mobileTab === "customers" ? "is-mobile-active" : ""}`}
              aria-label="Indicadores de clientes"
            >
              <div className="intel-card-head">
                <h2>
                  <Users aria-hidden="true" /> Clientes
                </h2>
              </div>
              <div className="intel-mini-stats">
                <div>
                  <span>Activos</span>
                  <b>{data.customers.activeCount}</b>
                </div>
                <div>
                  <span>Nuevos</span>
                  <b>{data.customers.newInPeriodCount}</b>
                </div>
                <div>
                  <span>Con compras</span>
                  <b>{data.customers.withConfirmedPurchasesCount}</b>
                </div>
                <div>
                  <span>Recompra (2+)</span>
                  <b>{data.customers.repeatCustomersCount}</b>
                </div>
              </div>
              <h3 className="intel-subhead">Top 5 por ventas confirmadas</h3>
              {data.customers.topCustomers.length === 0 ? (
                <p className="intel-empty-note">Sin compras confirmadas en este periodo.</p>
              ) : (
                <ul className="intel-rank-list">
                  {data.customers.topCustomers.map((c, idx) => (
                    <li key={`${c.customerId ?? c.name}-${idx}`}>
                      <div>
                        <b>{c.name}</b>
                        <small>
                          {c.channel === "wholesale" ? "Mayorista" : "Detal"} · {c.ordersCount}{" "}
                          {c.ordersCount === 1 ? "pedido" : "pedidos"}
                        </small>
                      </div>
                      <strong>{money(c.total)}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Productos e Inventario */}
            <section
              className={`intel-card intel-section-group ${mobileTab === "inventory" ? "is-mobile-active" : ""}`}
              aria-label="Productos e inventario"
            >
              <div className="intel-card-head">
                <h2>
                  <Package aria-hidden="true" /> Productos e inventario
                </h2>
              </div>
              <div className="intel-mini-stats cols-2">
                <div>
                  <span>Stock bajo (≤5)</span>
                  <b className={data.products.lowStockCount > 0 ? "is-warn-text" : ""}>
                    {data.products.lowStockCount}
                  </b>
                </div>
                <div>
                  <span>Agotados</span>
                  <b className={data.products.outOfStockCount > 0 ? "is-danger-text" : ""}>
                    {data.products.outOfStockCount}
                  </b>
                </div>
              </div>

              <h3 className="intel-subhead">Top 5 por ingresos</h3>
              {data.products.topByRevenue.length === 0 ? (
                <p className="intel-empty-note">Sin productos vendidos en este periodo.</p>
              ) : (
                <ul className="intel-rank-list">
                  {data.products.topByRevenue.map((p, idx) => (
                    <li key={`${p.productId ?? p.sku}-${idx}`}>
                      <div>
                        <b>{p.name}</b>
                        <small>
                          {p.sku} · {p.units} {p.units === 1 ? "und." : "unds."}
                        </small>
                      </div>
                      <strong>{money(p.revenue)}</strong>
                    </li>
                  ))}
                </ul>
              )}

              {data.products.lowStockAlerts.length > 0 && (
                <>
                  <h3 className="intel-subhead">Alertas de stock bajo</h3>
                  <ul className="intel-rank-list">
                    {data.products.lowStockAlerts.slice(0, 5).map((item) => (
                      <li key={item.productId}>
                        <div>
                          <b>{item.name}</b>
                          <small>{item.sku}</small>
                        </div>
                        <strong className="is-warn-text">{item.available} disp.</strong>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <p className="intel-footnote">{data.products.stagnantInventoryNote}</p>
            </section>

            {/* Proveedores */}
            <section
              className={`intel-card intel-section-group ${mobileTab === "suppliers" ? "is-mobile-active" : ""}`}
              aria-label="Indicadores de proveedores"
            >
              <div className="intel-card-head">
                <h2>
                  <Building2 aria-hidden="true" /> Proveedores
                </h2>
              </div>
              <div className="intel-mini-stats cols-2">
                <div>
                  <span>Deuda actual</span>
                  <b className={data.suppliers.currentDebt > 0 ? "is-danger-text" : ""}>
                    {money(data.suppliers.currentDebt)}
                  </b>
                </div>
                <div>
                  <span>Vencidas</span>
                  <b className={data.suppliers.overdueObligationsCount > 0 ? "is-danger-text" : ""}>
                    {data.suppliers.overdueObligationsCount}
                  </b>
                </div>
              </div>
              <div className="intel-supplier-next">
                <span>Próximo vencimiento</span>
                {data.suppliers.nextDue ? (
                  <b>
                    {data.suppliers.nextDue.supplierName} ·{" "}
                    {money(data.suppliers.nextDue.remainingBalance)} (
                    {formatDateShort(data.suppliers.nextDue.dueAt)})
                  </b>
                ) : (
                  <small>Sin vencimientos pendientes</small>
                )}
              </div>

              <h3 className="intel-subhead">Top 5 por pagos netos del periodo</h3>
              {data.suppliers.topSuppliersByNetPaid.length === 0 ? (
                <p className="intel-empty-note">Sin pagos a proveedores en este periodo.</p>
              ) : (
                <ul className="intel-rank-list">
                  {data.suppliers.topSuppliersByNetPaid.map((s) => (
                    <li key={s.supplierId}>
                      <div>
                        <b>{s.name}</b>
                      </div>
                      <strong>{money(s.netPaid)}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
