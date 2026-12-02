"use client";

import {
  CalendarDays,
  Check,
  ChevronDown,
  CircleDollarSign,
  Download,
  TrendingUp,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { AdminRole } from "@/lib/auth/admin";

type PeriodKey = "this-month" | "prev-month" | "last-3" | "last-6" | "this-year" | "custom";
type BiTab = "resumen" | "canales" | "inventario";
type WholesaleClient = { name: string; amount: number; orders: number };
type StaleItem = { name: string; days: number; units: number; value: number; risk: "Alto" | "Medio" };
type PeriodData = {
  key: PeriodKey;
  optionLabel: string;
  periodTitle: string;
  compareLabel: string;
  sales: number;
  salesDelta: string;
  freeProfit: number;
  profitDelta: string;
  marginPct: string;
  marginDelta: string;
  orders: number;
  ordersNote: string;
  wholesaleSales: number;
  retailSales: number;
  wholesaleMargin: number;
  retailMargin: number;
  marginDiffText: string;
  merchandise: number;
  expenses: number;
  trendTitle: string;
  trendSubtitle: string;
  trendMaxLabel: string;
  trendMidLabel: string;
  trendInsightBold: string;
  trendInsightRest: string;
  fullBars: number[];
  shortBars: { label: string; value: number; pct: number }[];
  topClients: WholesaleClient[];
  staleItems: StaleItem[];
};

const money = (v: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(v);

const formatM = (v: number) => {
  const m = v / 1_000_000;
  const decimals = m < 10 ? 2 : 1;
  return `$${m.toLocaleString("es-CO", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}M`;
};

const PERIODS: PeriodData[] = [
  {
    key: "this-month",
    optionLabel: "Este mes",
    periodTitle: "Noviembre 2026",
    compareLabel: "frente a octubre",
    sales: 30000000,
    salesDelta: "+12,8% vs octubre",
    freeProfit: 4850000,
    profitDelta: "+6,4% frente al periodo anterior",
    marginPct: "16,2%",
    marginDelta: "+1,1 puntos",
    orders: 184,
    ordersNote: "22 por entregar",
    wholesaleSales: 15000000,
    retailSales: 15000000,
    wholesaleMargin: 32,
    retailMargin: 48,
    marginDiffText: "Detal deja $2,4M más de margen con el mismo nivel de venta",
    merchandise: 21200000,
    expenses: 3950000,
    trendTitle: "Tendencia de ventas",
    trendSubtitle: "Últimas 6 semanas · millones COP",
    trendMaxLabel: "$50M",
    trendMidLabel: "$25M",
    trendInsightBold: "La venta creció 26%",
    trendInsightRest: "en cuatro semanas; el margen mayorista se mantuvo estable",
    fullBars: [18, 22, 19, 26, 24, 31, 29, 35, 38, 36, 43, 48],
    shortBars: [
      { label: "S7", value: 29, pct: 58 },
      { label: "S8", value: 35, pct: 70 },
      { label: "S9", value: 38, pct: 76 },
      { label: "S10", value: 36, pct: 72 },
      { label: "S11", value: 43, pct: 86 },
      { label: "S12", value: 48, pct: 96 },
    ],
    topClients: [
      { name: "Joyería Valentina", amount: 4200000, orders: 9 },
      { name: "Accesorios Luna", amount: 3150000, orders: 7 },
      { name: "Distribuciones Mía", amount: 2480000, orders: 6 },
      { name: "Brillos del Caribe", amount: 1920000, orders: 5 },
      { name: "Boutique Aurora", amount: 1350000, orders: 4 },
    ],
    staleItems: [
      { name: "Tops Corazón", days: 28, units: 10, value: 450000, risk: "Alto" },
      { name: "Tobillera Veneciana", days: 21, units: 6, value: 378000, risk: "Medio" },
      { name: "Dije Estrella Mini", days: 16, units: 8, value: 296000, risk: "Medio" },
    ],
  },
  {
    key: "prev-month",
    optionLabel: "Mes anterior",
    periodTitle: "Octubre 2026",
    compareLabel: "frente a septiembre",
    sales: 26600000,
    salesDelta: "+5,2% vs septiembre",
    freeProfit: 4560000,
    profitDelta: "+4,1% frente al periodo anterior",
    marginPct: "17,1%",
    marginDelta: "+0,4 puntos",
    orders: 168,
    ordersNote: "Todos entregados",
    wholesaleSales: 13800000,
    retailSales: 12800000,
    wholesaleMargin: 31,
    retailMargin: 47,
    marginDiffText: "Detal dejó $1,7M más de margen aunque vendió menos volumen",
    merchandise: 18440000,
    expenses: 3600000,
    trendTitle: "Tendencia de ventas",
    trendSubtitle: "Últimas 6 semanas · millones COP",
    trendMaxLabel: "$45M",
    trendMidLabel: "$22M",
    trendInsightBold: "Octubre cerró estable",
    trendInsightRest: "con repunte en la última quincena por reposición mayorista",
    fullBars: [16, 19, 18, 21, 22, 24, 23, 26, 28, 27, 31, 34],
    shortBars: [
      { label: "S1", value: 23, pct: 54 },
      { label: "S2", value: 26, pct: 62 },
      { label: "S3", value: 28, pct: 67 },
      { label: "S4", value: 27, pct: 64 },
      { label: "S5", value: 31, pct: 74 },
      { label: "S6", value: 34, pct: 82 },
    ],
    topClients: [
      { name: "Joyería Valentina", amount: 3850000, orders: 8 },
      { name: "Accesorios Luna", amount: 2900000, orders: 6 },
      { name: "Distribuciones Mía", amount: 2250000, orders: 5 },
      { name: "Brillos del Caribe", amount: 1740000, orders: 4 },
      { name: "Boutique Aurora", amount: 1210000, orders: 4 },
    ],
    staleItems: [
      { name: "Tops Corazón", days: 24, units: 11, value: 495000, risk: "Alto" },
      { name: "Tobillera Veneciana", days: 19, units: 7, value: 441000, risk: "Medio" },
      { name: "Dije Estrella Mini", days: 14, units: 8, value: 296000, risk: "Medio" },
    ],
  },
  {
    key: "last-3",
    optionLabel: "Últimos 3 meses",
    periodTitle: "Sep – Nov 2026",
    compareLabel: "frente al trimestre anterior",
    sales: 84200000,
    salesDelta: "+14,6% trimestral",
    freeProfit: 13840000,
    profitDelta: "+9,2% frente al periodo anterior",
    marginPct: "16,4%",
    marginDelta: "+0,8 puntos",
    orders: 518,
    ordersNote: "Promedio 173/mes",
    wholesaleSales: 43800000,
    retailSales: 40400000,
    wholesaleMargin: 32,
    retailMargin: 48,
    marginDiffText: "Detal dejó $5,4M más de margen en el trimestre",
    merchandise: 58960000,
    expenses: 11400000,
    trendTitle: "Tendencia de ventas",
    trendSubtitle: "Últimas 6 quincenas · millones COP",
    trendMaxLabel: "$18M",
    trendMidLabel: "$9M",
    trendInsightBold: "Crecimiento sostenido de 14,6%",
    trendInsightRest: "impulsado por pedidos recurrentes de 3 mayoristas",
    fullBars: [20, 22, 25, 24, 27, 29, 28, 31, 34, 36, 41, 45],
    shortBars: [
      { label: "Sep 1", value: 12, pct: 62 },
      { label: "Sep 2", value: 13, pct: 68 },
      { label: "Oct 1", value: 13, pct: 70 },
      { label: "Oct 2", value: 14, pct: 76 },
      { label: "Nov 1", value: 15, pct: 84 },
      { label: "Nov 2", value: 17, pct: 94 },
    ],
    topClients: [
      { name: "Joyería Valentina", amount: 11900000, orders: 25 },
      { name: "Accesorios Luna", amount: 9100000, orders: 20 },
      { name: "Distribuciones Mía", amount: 7200000, orders: 17 },
      { name: "Brillos del Caribe", amount: 5400000, orders: 14 },
      { name: "Boutique Aurora", amount: 3950000, orders: 11 },
    ],
    staleItems: [
      { name: "Tops Corazón", days: 28, units: 10, value: 450000, risk: "Alto" },
      { name: "Tobillera Veneciana", days: 21, units: 6, value: 378000, risk: "Medio" },
      { name: "Dije Estrella Mini", days: 16, units: 8, value: 296000, risk: "Medio" },
    ],
  },
  {
    key: "last-6",
    optionLabel: "Últimos 6 meses",
    periodTitle: "Jun – Nov 2026",
    compareLabel: "frente al semestre anterior",
    sales: 161500000,
    salesDelta: "+18,4% semestral",
    freeProfit: 26480000,
    profitDelta: "+11,5% frente al periodo anterior",
    marginPct: "16,4%",
    marginDelta: "+1,2 puntos",
    orders: 992,
    ordersNote: "Promedio 165/mes",
    wholesaleSales: 82400000,
    retailSales: 79100000,
    wholesaleMargin: 32,
    retailMargin: 48,
    marginDiffText: "Detal dejó $11,6M más de margen en 6 meses",
    merchandise: 112920000,
    expenses: 22100000,
    trendTitle: "Tendencia de ventas",
    trendSubtitle: "Últimos 6 meses · millones COP",
    trendMaxLabel: "$35M",
    trendMidLabel: "$18M",
    trendInsightBold: "Tendencia semestral al alza",
    trendInsightRest: "con noviembre marcando el pico del semestre",
    fullBars: [22, 23, 24, 25, 26, 27, 25, 28, 27, 26, 29, 30],
    shortBars: [
      { label: "Jun", value: 24, pct: 68 },
      { label: "Jul", value: 25, pct: 72 },
      { label: "Ago", value: 27, pct: 77 },
      { label: "Sep", value: 28, pct: 80 },
      { label: "Oct", value: 27, pct: 76 },
      { label: "Nov", value: 30, pct: 92 },
    ],
    topClients: [
      { name: "Joyería Valentina", amount: 22400000, orders: 46 },
      { name: "Accesorios Luna", amount: 17200000, orders: 38 },
      { name: "Distribuciones Mía", amount: 13600000, orders: 31 },
      { name: "Brillos del Caribe", amount: 10300000, orders: 26 },
      { name: "Boutique Aurora", amount: 7600000, orders: 21 },
    ],
    staleItems: [
      { name: "Tops Corazón", days: 28, units: 10, value: 450000, risk: "Alto" },
      { name: "Tobillera Veneciana", days: 21, units: 6, value: 378000, risk: "Medio" },
      { name: "Dije Estrella Mini", days: 16, units: 8, value: 296000, risk: "Medio" },
    ],
  },
  {
    key: "this-year",
    optionLabel: "Este año",
    periodTitle: "Ene – Nov 2026",
    compareLabel: "frente a 2025",
    sales: 289400000,
    salesDelta: "+21,3% anual",
    freeProfit: 47850000,
    profitDelta: "+15,2% frente al periodo anterior",
    marginPct: "16,5%",
    marginDelta: "+1,4 puntos",
    orders: 1780,
    ordersNote: "11 meses acumulados",
    wholesaleSales: 147600000,
    retailSales: 141800000,
    wholesaleMargin: 32,
    retailMargin: 48,
    marginDiffText: "Detal dejó $20,8M más de margen en lo corrido del año",
    merchandise: 201850000,
    expenses: 39700000,
    trendTitle: "Tendencia de ventas",
    trendSubtitle: "Últimos 6 meses · millones COP",
    trendMaxLabel: "$35M",
    trendMidLabel: "$18M",
    trendInsightBold: "Año récord en rentabilidad",
    trendInsightRest: "con margen neto estable por encima de 16%",
    fullBars: [19, 21, 22, 24, 25, 24, 25, 27, 28, 27, 29, 30],
    shortBars: [
      { label: "Jun", value: 24, pct: 68 },
      { label: "Jul", value: 25, pct: 72 },
      { label: "Ago", value: 27, pct: 77 },
      { label: "Sep", value: 28, pct: 80 },
      { label: "Oct", value: 27, pct: 76 },
      { label: "Nov", value: 30, pct: 92 },
    ],
    topClients: [
      { name: "Joyería Valentina", amount: 39800000, orders: 82 },
      { name: "Accesorios Luna", amount: 30600000, orders: 67 },
      { name: "Distribuciones Mía", amount: 24200000, orders: 54 },
      { name: "Brillos del Caribe", amount: 18500000, orders: 45 },
      { name: "Boutique Aurora", amount: 13400000, orders: 36 },
    ],
    staleItems: [
      { name: "Tops Corazón", days: 28, units: 10, value: 450000, risk: "Alto" },
      { name: "Tobillera Veneciana", days: 21, units: 6, value: 378000, risk: "Medio" },
      { name: "Dije Estrella Mini", days: 16, units: 8, value: 296000, risk: "Medio" },
    ],
  },
  {
    key: "custom",
    optionLabel: "Rango personalizado",
    periodTitle: "15 oct – 15 nov 2026",
    compareLabel: "frente a 30 días previos",
    sales: 28400000,
    salesDelta: "+9,1% vs rango previo",
    freeProfit: 4620000,
    profitDelta: "+5,8% frente al periodo anterior",
    marginPct: "16,3%",
    marginDelta: "+0,6 puntos",
    orders: 175,
    ordersNote: "Corte personalizado",
    wholesaleSales: 14500000,
    retailSales: 13900000,
    wholesaleMargin: 32,
    retailMargin: 48,
    marginDiffText: "Detal deja $2,0M más de margen en este corte",
    merchandise: 19980000,
    expenses: 3800000,
    trendTitle: "Tendencia de ventas",
    trendSubtitle: "6 cortes del rango · millones COP",
    trendMaxLabel: "$6M",
    trendMidLabel: "$3M",
    trendInsightBold: "El cierre del rango aceleró 19%",
    trendInsightRest: "con mejor ticket promedio en canal detal",
    fullBars: [20, 22, 23, 25, 26, 29, 28, 31, 34, 35, 39, 42],
    shortBars: [
      { label: "C1", value: 4, pct: 60 },
      { label: "C2", value: 4, pct: 66 },
      { label: "C3", value: 5, pct: 72 },
      { label: "C4", value: 5, pct: 75 },
      { label: "C5", value: 5, pct: 84 },
      { label: "C6", value: 6, pct: 92 },
    ],
    topClients: [
      { name: "Joyería Valentina", amount: 4020000, orders: 8 },
      { name: "Accesorios Luna", amount: 3010000, orders: 7 },
      { name: "Distribuciones Mía", amount: 2360000, orders: 5 },
      { name: "Brillos del Caribe", amount: 1840000, orders: 5 },
      { name: "Boutique Aurora", amount: 1290000, orders: 4 },
    ],
    staleItems: [
      { name: "Tops Corazón", days: 28, units: 10, value: 450000, risk: "Alto" },
      { name: "Tobillera Veneciana", days: 21, units: 6, value: 378000, risk: "Medio" },
      { name: "Dije Estrella Mini", days: 16, units: 8, value: 296000, risk: "Medio" },
    ],
  },
];

function PanelTitle({ title, text }: { title: string; text: string }) {
  return (
    <div className="panel-title">
      <div>
        <h2>{title}</h2>
        <p>{text}</p>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  delta,
  accent,
  neutral,
}: {
  label: string;
  value: string;
  delta: string;
  accent?: boolean;
  neutral?: boolean;
}) {
  return (
    <div className={`stat ${accent ? "accent" : ""}`}>
      <span>{label}</span>
      <b>{value}</b>
      <small className={neutral ? "neutral" : ""}>{delta}</small>
    </div>
  );
}

export default function IntelligenceView({ role = "owner" }: { role?: AdminRole }) {
  const [periodKey, setPeriodKey] = useState<PeriodKey>("this-month");
  const [periodOpen, setPeriodOpen] = useState(false);
  const [tab, setTab] = useState<BiTab>("resumen");
  const [promoNotice, setPromoNotice] = useState("");
  const canWrite = role !== "viewer";

  useEffect(() => {
    if (!periodOpen) return;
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
  }, [periodOpen]);

  const data = PERIODS.find((p) => p.key === periodKey) ?? PERIODS[0];
  const avgTicket = Math.round(data.sales / data.orders / 1000) * 1000;
  const wholesaleShare = Math.round((data.wholesaleSales / data.sales) * 100);
  const retailShare = 100 - wholesaleShare;
  const wholesaleGross = Math.round(data.wholesaleSales * (data.wholesaleMargin / 100));
  const retailGross = Math.round(data.retailSales * (data.retailMargin / 100));
  const grossDiff = Math.abs(retailGross - wholesaleGross);
  const merchPct = ((data.merchandise / data.sales) * 100).toFixed(1).replace(".", ",");
  const expPct = ((data.expenses / data.sales) * 100).toFixed(1).replace(".", ",");
  const top3Total = data.topClients.slice(0, 3).reduce((s, c) => s + c.amount, 0);
  const top3Pct = Math.round((top3Total / data.wholesaleSales) * 100);
  const sortedStale = [...data.staleItems].sort((a, b) => b.days - a.days);
  const staleTotal = sortedStale.reduce((s, x) => s + x.value, 0);
  const staleAvgDays = Math.round(sortedStale.reduce((s, x) => s + x.days, 0) / sortedStale.length);

  const triggerPromo = (name: string) => {
    setPromoNotice(`Promoción rápida creada para ${name}`);
    window.setTimeout(() => setPromoNotice(""), 3000);
  };

  return (
    <div className="app-page dashboard-page">
      {promoNotice && (
        <div className="success-toast">
          <Check />
          {promoNotice}
        </div>
      )}

      <div className="bi-desktop-view">
        <div className="page-heading">
          <div>
            <span className="kicker">Inteligencia de negocio</span>
            <h1>{data.periodTitle}</h1>
            <p>Una lectura clara de ventas, margen e inventario</p>
          </div>
          <div className="page-actions">
            <button type="button">
              <Download /> Exportar
            </button>
            <button type="button" onClick={() => setPeriodOpen(true)}>
              <CalendarDays /> {data.optionLabel} <ChevronDown />
            </button>
          </div>
        </div>
        <div className="stats">
          <Stat label="Ventas netas" value={money(data.sales)} delta={data.salesDelta} />
          <Stat label="Ganancia libre" value={money(data.freeProfit)} delta={data.profitDelta} accent />
          <Stat label="Margen neto" value={data.marginPct} delta={data.marginDelta} />
          <Stat label="Pedidos" value={String(data.orders)} delta={data.ordersNote} neutral />
        </div>
        <div className="bi-grid">
          <section className="bi-panel sales-chart">
            <PanelTitle title="Ventas y margen" text="Últimas 12 semanas · millones COP" />
            <div className="chart">
              <div className="y-axis">
                <span>{data.trendMaxLabel}</span>
                <span>{data.trendMidLabel}</span>
                <span>$0</span>
              </div>
              <div className="bars">
                {data.fullBars.map((v, i) => (
                  <div className="bar-group" key={i}>
                    <div className="bar" style={{ height: `${v * 2}%` }}>
                      <i style={{ height: `${Math.max(16, v * 0.38)}%` }} />
                    </div>
                    <span>{["S1", "S2", "S3", "S4"][i % 4]}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="chart-insight">
              <TrendingUp />
              <span>
                <b>{data.trendInsightBold}</b> {data.trendInsightRest}
              </span>
            </div>
          </section>
          <section className="bi-panel channel">
            <PanelTitle title="Canales" text="Venta y rentabilidad" />
            <div className="channel-total">
              <small>Venta total</small>
              <b>{formatM(data.sales)}</b>
            </div>
            <div className="split-bar">
              <i style={{ width: `${wholesaleShare}%` }} />
              <span style={{ width: `${retailShare}%` }} />
            </div>
            <div className="channel-rows">
              <div>
                <span>
                  <i className="gold-dot" />
                  Mayorista
                </span>
                <b>{formatM(data.wholesaleSales)}</b>
                <small>{data.wholesaleMargin}% margen bruto</small>
              </div>
              <div>
                <span>
                  <i className="dark-dot" />
                  Detal
                </span>
                <b>{formatM(data.retailSales)}</b>
                <small>{data.retailMargin}% margen bruto</small>
              </div>
            </div>
            <div className="insight-note">
              <CircleDollarSign />
              <p>
                <b>{data.marginDiffText}</b>
              </p>
            </div>
          </section>
        </div>
        <div className="bi-lower">
          <section className="bi-panel profit">
            <PanelTitle title="De ventas a plata libre" text="Qué pasó con cada peso vendido" />
            <div className="waterfall">
              {[
                ["Ventas", formatM(data.sales), "100%"],
                ["Mercancía", `−${formatM(data.merchandise)}`, `${((data.merchandise / data.sales) * 100).toFixed(1)}%`],
                ["Gastos", `−${formatM(data.expenses)}`, `${((data.expenses / data.sales) * 100).toFixed(1)}%`],
                ["Plata libre", formatM(data.freeProfit), `${((data.freeProfit / data.sales) * 100).toFixed(1)}%`],
              ].map((x, i) => (
                <div className={i === 3 ? "free" : ""} key={x[0]}>
                  <span>{x[0]}</span>
                  <b>{x[1]}</b>
                  <i style={{ width: x[2] }} />
                </div>
              ))}
            </div>
          </section>
          <section className="bi-panel rotation">
            <PanelTitle title="Capital inmovilizado" text="Referencias con baja rotación" />
            {sortedStale.map((x, i) => (
              <div className="rotation-row" key={x.name}>
                <span className={i === 0 ? "risk bad" : "risk"}>{x.days}d</span>
                <div>
                  <b>{x.name}</b>
                  <small>{x.units} unidades sin rotar</small>
                </div>
                <strong>{money(x.value)}</strong>
                {canWrite && (
                  <button type="button" onClick={() => triggerPromo(x.name)}>
                    Crear promo
                  </button>
                )}
              </div>
            ))}
          </section>
        </div>
      </div>

      <div className="bi-mobile-view">
        <div className="bi-period-bar">
          <button
            type="button"
            className="bi-period-trigger"
            aria-label={`Periodo seleccionado: ${data.periodTitle}. Cambiar periodo`}
            aria-haspopup="dialog"
            aria-expanded={periodOpen}
            onClick={() => setPeriodOpen(true)}
          >
            <CalendarDays strokeWidth={1.7} />
            <span>
              <b>{data.periodTitle}</b>
              <small>{data.optionLabel}</small>
            </span>
            <ChevronDown />
          </button>
        </div>

        <div className="bi-tabs-sticky">
          <div className="bi-tabs" role="group" aria-label="Secciones de inteligencia">
            <button
              type="button"
              aria-pressed={tab === "resumen"}
              className={tab === "resumen" ? "active" : ""}
              onClick={() => setTab("resumen")}
            >
              Resumen
            </button>
            <button
              type="button"
              aria-pressed={tab === "canales"}
              className={tab === "canales" ? "active" : ""}
              onClick={() => setTab("canales")}
            >
              Canales
            </button>
            <button
              type="button"
              aria-pressed={tab === "inventario"}
              className={tab === "inventario" ? "active" : ""}
              onClick={() => setTab("inventario")}
            >
              Inventario
            </button>
          </div>
        </div>

        <div className="bi-tab-panel" key={`${tab}-${periodKey}`}>
          {tab === "resumen" && (
            <>
              <section className="bi-hero-card">
                <span className="bi-hero-label">Ganancia libre</span>
                <strong className="bi-hero-value">{money(data.freeProfit)}</strong>
                <span className="bi-hero-delta">{data.profitDelta}</span>
                <small className="bi-hero-note">Disponible después de mercancía y gastos</small>
              </section>

              <div className="bi-kpi-grid">
                <div className="bi-kpi">
                  <span>Ventas netas</span>
                  <b>{money(data.sales)}</b>
                </div>
                <div className="bi-kpi">
                  <span>Margen neto</span>
                  <b>{data.marginPct}</b>
                </div>
                <div className="bi-kpi">
                  <span>Pedidos</span>
                  <b>{data.orders}</b>
                </div>
                <div className="bi-kpi">
                  <span>Ticket promedio</span>
                  <b>{money(avgTicket)}</b>
                </div>
              </div>

              <section className="bi-card bi-channel-compare">
                <div className="bi-card-head">
                  <h2>Mayor vs. detal</h2>
                  <span>
                    {wholesaleShare}% / {retailShare}%
                  </span>
                </div>
                <div className="split-bar">
                  <i style={{ width: `${wholesaleShare}%` }} />
                  <span style={{ width: `${retailShare}%` }} />
                </div>
                <div className="bi-channel-pair">
                  <div>
                    <span>
                      <i className="gold-dot" />
                      Mayorista
                    </span>
                    <b>{formatM(data.wholesaleSales)}</b>
                    <small>Margen {data.wholesaleMargin}%</small>
                  </div>
                  <div>
                    <span>
                      <i className="dark-dot" />
                      Detal
                    </span>
                    <b>{formatM(data.retailSales)}</b>
                    <small>Margen {data.retailMargin}%</small>
                  </div>
                </div>
                <div className="bi-inline-insight">
                  <CircleDollarSign />
                  <span>{data.marginDiffText}</span>
                </div>
              </section>

              <section className="bi-card bi-trend-card">
                <div className="bi-card-head">
                  <h2>{data.trendTitle}</h2>
                  <span>{data.trendSubtitle}</span>
                </div>
                <div className="bi-compact-chart">
                  <div className="bi-compact-bars">
                    {data.shortBars.map((bar) => (
                      <div className="bi-compact-col" key={bar.label}>
                        <div className="bi-compact-bar-wrap">
                          <div className="bi-compact-bar" style={{ height: `${bar.pct}%` }}>
                            <i style={{ height: `${Math.max(24, Math.round(bar.pct * 0.42))}%` }} />
                          </div>
                        </div>
                        <span>{bar.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="bi-inline-insight">
                  <TrendingUp />
                  <span>
                    <b>{data.trendInsightBold}</b> {data.trendInsightRest}
                  </span>
                </div>
              </section>

              <section className="bi-card bi-ledger-card">
                <div className="bi-card-head">
                  <h2>De ventas a plata libre</h2>
                  <span>{data.periodTitle}</span>
                </div>
                <div className="bi-ledger">
                  <div className="bi-ledger-row">
                    <span>Ventas</span>
                    <b>{formatM(data.sales)}</b>
                  </div>
                  <div className="bi-ledger-row">
                    <span>
                      − Mercancía <small>{merchPct}%</small>
                    </span>
                    <b>{formatM(data.merchandise)}</b>
                  </div>
                  <div className="bi-ledger-row">
                    <span>
                      − Gastos <small>{expPct}%</small>
                    </span>
                    <b>{formatM(data.expenses)}</b>
                  </div>
                  <div className="bi-ledger-row total">
                    <span>
                      = Plata libre <small>{data.marginPct}</small>
                    </span>
                    <b>{formatM(data.freeProfit)}</b>
                  </div>
                </div>
              </section>
            </>
          )}

          {tab === "canales" && (
            <>
              <section className="bi-card bi-channels-main">
                <div className="bi-channels-total">
                  <span>Venta total del periodo</span>
                  <b>{money(data.sales)}</b>
                </div>
                <div className="split-bar">
                  <i style={{ width: `${wholesaleShare}%` }} />
                  <span style={{ width: `${retailShare}%` }} />
                </div>
                <div className="bi-channels-duo">
                  <div>
                    <span className="bi-ch-tag">
                      <i className="gold-dot" />
                      Mayorista
                    </span>
                    <strong>{formatM(data.wholesaleSales)}</strong>
                    <small>
                      {wholesaleShare}% participación · {data.wholesaleMargin}% margen
                    </small>
                  </div>
                  <div>
                    <span className="bi-ch-tag">
                      <i className="dark-dot" />
                      Detal
                    </span>
                    <strong>{formatM(data.retailSales)}</strong>
                    <small>
                      {retailShare}% participación · {data.retailMargin}% margen
                    </small>
                  </div>
                </div>
                <div className="bi-margin-diff">
                  <span>Diferencia real de margen</span>
                  <b>+{formatM(grossDiff)} a favor de Detal</b>
                </div>
              </section>

              <section className="bi-card bi-wholesale-clients">
                <div className="bi-card-head">
                  <h2>Principales clientes mayoristas</h2>
                  <span>Top 5</span>
                </div>
                <p className="bi-top3-note">
                  Los primeros 3 representan <b>{top3Pct}%</b> de la venta mayorista
                </p>
                <div className="bi-client-list">
                  {data.topClients.map((client, idx) => {
                    const share = Math.round((client.amount / data.wholesaleSales) * 100);
                    return (
                      <div className="bi-client-row" key={client.name}>
                        <span className={`bi-client-rank ${idx < 3 ? "top" : ""}`}>{idx + 1}</span>
                        <div className="bi-client-info">
                          <div className="bi-client-line">
                            <b>{client.name}</b>
                            <strong>{money(client.amount)}</strong>
                          </div>
                          <div className="bi-client-sub">
                            <small>{client.orders} pedidos</small>
                            <small>{share}%</small>
                          </div>
                          <span className="bi-client-bar">
                            <i style={{ width: `${Math.min(100, share * 2.4)}%` }} />
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <div className="bi-conclusion">
                <CircleDollarSign />
                <p>
                  Detal genera más margen, mientras los 3 principales mayoristas concentran gran
                  parte del volumen.
                </p>
              </div>
            </>
          )}

          {tab === "inventario" && (
            <>
              <section className="bi-stale-summary">
                <div>
                  <span>Dinero quieto</span>
                  <b>{money(staleTotal)}</b>
                </div>
                <div>
                  <span>Referencias</span>
                  <b>{sortedStale.length}</b>
                </div>
                <div>
                  <span>Promedio sin rotar</span>
                  <b>{staleAvgDays} días</b>
                </div>
              </section>

              <section className="bi-card bi-stale-card">
                <div className="bi-card-head">
                  <h2>Capital inmovilizado</h2>
                  <span>Mayor a menor riesgo</span>
                </div>
                <div className="bi-stale-list">
                  {sortedStale.map((item) => (
                    <div className="bi-stale-row" key={item.name}>
                      <div className="bi-stale-main">
                        <div className="bi-stale-top">
                          <b>{item.name}</b>
                          <span className={`bi-risk-pill ${item.risk === "Alto" ? "high" : "mid"}`}>
                            Riesgo {item.risk.toLowerCase()}
                          </span>
                        </div>
                        <div className="bi-stale-meta">
                          <span>{item.days} días sin rotar</span>
                          <span>·</span>
                          <span>{item.units} und.</span>
                        </div>
                        <strong className="bi-stale-value">{money(item.value)}</strong>
                      </div>
                      {canWrite && (
                        <button
                          type="button"
                          className="bi-promo-btn"
                          onClick={() => triggerPromo(item.name)}
                        >
                          Crear promo
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      {periodOpen && (
        <div className="overlay period-overlay" onMouseDown={() => setPeriodOpen(false)}>
          <section
            className="period-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Seleccionar periodo"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" aria-hidden="true">
              <span />
            </div>
            <header className="period-sheet-head">
              <div>
                <h3>Periodo de análisis</h3>
                <small>Actualiza las cifras de Inteligencia</small>
              </div>
              <button
                type="button"
                className="close"
                aria-label="Cerrar selector de periodo"
                onClick={() => setPeriodOpen(false)}
              >
                <X />
              </button>
            </header>
            <div className="period-options">
              {PERIODS.map((opt) => (
                <button
                  type="button"
                  key={opt.key}
                  className={opt.key === periodKey ? "active" : ""}
                  onClick={() => {
                    setPeriodKey(opt.key);
                    setPeriodOpen(false);
                  }}
                >
                  <div>
                    <b>{opt.optionLabel}</b>
                    <small>{opt.periodTitle}</small>
                  </div>
                  {opt.key === periodKey && <Check />}
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
