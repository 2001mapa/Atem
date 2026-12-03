"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Info,
  Mail,
  RefreshCw,
  X,
} from "lucide-react";
import type {
  AdminAlertItem,
  AlertCategory,
  AlertsSummaryCounts,
} from "@/lib/alerts/engine";

interface AlertsResponse {
  alerts: AdminAlertItem[];
  counts: AlertsSummaryCounts;
  emailStatus: {
    configured: boolean;
    label: string;
  };
  generatedAt: string;
}

type FilterKey = "all" | AlertCategory;

const FILTER_TABS: Array<{ id: FilterKey; label: string }> = [
  { id: "all", label: "Todas" },
  { id: "orders", label: "Pedidos" },
  { id: "inventory", label: "Inventario" },
  { id: "suppliers", label: "Proveedores" },
];

const formatAlertDate = (iso: string) => {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("es-CO", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
};

export default function AdminAlertsBell() {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/alerts", { cache: "no-store" });
      if (!res.ok) {
        setError("No pudimos cargar las alertas.");
        return;
      }
      const json = (await res.json()) as AlertsResponse;
      setData(json);
    } catch {
      setError("Error de conexión al consultar alertas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  const closeDrawer = useCallback(() => {
    setOpen(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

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
  }, [open, closeDrawer]);

  const filteredAlerts = useMemo(() => {
    if (!data) return [];
    if (filter === "all") return data.alerts;
    return data.alerts.filter((item) => item.category === filter);
  }, [data, filter]);

  const badgeCount = data ? data.counts.actionable : 0;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="alerts-bell-btn"
        aria-label={
          badgeCount > 0
            ? `Centro de alertas (${badgeCount} pendientes)`
            : "Centro de alertas"
        }
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          void loadAlerts();
        }}
      >
        <Bell aria-hidden="true" />
        {badgeCount > 0 && (
          <span
            className={`alerts-bell-badge ${data && data.counts.critical > 0 ? "is-critical" : ""}`}
          >
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="order-drawer-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeDrawer();
          }}
        >
          <aside
            className="order-drawer alerts-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Centro de alertas"
          >
            <header className="order-drawer-head">
              <div className="order-drawer-head-top">
                <div className="order-drawer-title-group">
                  <h2>Alertas</h2>
                  {data && (
                    <span className="alerts-summary-pill">
                      {data.counts.critical} crít. · {data.counts.warning} adv.
                    </span>
                  )}
                </div>
                <div className="alerts-head-controls">
                  <button
                    type="button"
                    className="alerts-refresh-icon"
                    aria-label="Actualizar alertas"
                    disabled={loading}
                    onClick={() => void loadAlerts()}
                  >
                    <RefreshCw className={loading ? "spin" : ""} aria-hidden="true" />
                  </button>
                  <button
                    ref={closeRef}
                    type="button"
                    className="order-drawer-close"
                    aria-label="Cerrar alertas"
                    onClick={closeDrawer}
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="alerts-filter-row" role="tablist" aria-label="Filtrar alertas">
                {FILTER_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === tab.id}
                    className={`alerts-filter-chip ${filter === tab.id ? "active" : ""}`}
                    onClick={() => setFilter(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </header>

            <div className="order-drawer-body">
              {error && (
                <div className="orders-error" role="alert">
                  {error}
                </div>
              )}

              {loading && !data ? (
                <div className="orders-empty">Consultando alertas…</div>
              ) : filteredAlerts.length === 0 ? (
                <div className="alerts-empty-state">
                  <CheckCircle2 aria-hidden="true" />
                  <strong>Todo está al día</strong>
                  <small>No hay alertas activas en esta vista.</small>
                </div>
              ) : (
                <ul className="alerts-list">
                  {filteredAlerts.map((alert) => (
                    <li key={alert.id}>
                      <Link
                        href={alert.href}
                        className={`alert-item is-${alert.severity}`}
                        onClick={closeDrawer}
                      >
                        <span className="alert-item-icon" aria-hidden="true">
                          {alert.severity === "critical" ? (
                            <AlertCircle />
                          ) : alert.severity === "warning" ? (
                            <AlertTriangle />
                          ) : (
                            <Info />
                          )}
                        </span>
                        <div className="alert-item-body">
                          <div className="alert-item-top">
                            <strong>{alert.title}</strong>
                            {alert.channel && (
                              <span className="alert-channel-tag">{alert.channel}</span>
                            )}
                          </div>
                          <p>{alert.description}</p>
                          <small>{formatAlertDate(alert.date)}</small>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <footer className="order-drawer-foot alerts-drawer-foot">
              <div className="alerts-email-status">
                <Mail aria-hidden="true" />
                <span>{data?.emailStatus.label ?? "Correo automático no configurado"}</span>
              </div>
            </footer>
          </aside>
        </div>
      )}
    </>
  );
}
