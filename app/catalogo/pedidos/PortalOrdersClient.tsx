"use client";

import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  MessageCircle,
  Package,
  ShoppingBag,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildWhatsAppOrderUrl,
  formatOrderChannelLabel,
  type OrderChannel,
} from "@/lib/orders/whatsapp";
import { formatCustomerOrderStatus } from "@/lib/portal/orders";

type CustomerOrderSummary = {
  id: string;
  orderNumber: number;
  channel: OrderChannel;
  status: string;
  paymentStatus: "paid" | "unpaid";
  subtotal: number;
  shipping: number;
  total: number;
  itemsCount: number;
  productsSummary: string;
  createdAt: string;
  reservationExpiresAt: string | null;
};

type CustomerOrderDetailResponse = {
  order: {
    id: string;
    orderNumber: number;
    customerName: string;
    channel: OrderChannel;
    status: string;
    paymentStatus: "paid" | "unpaid";
    subtotal: number;
    shipping: number;
    total: number;
    createdAt: string;
    confirmedAt: string | null;
    cancelledAt: string | null;
    reservationExpiresAt: string | null;
  };
  items: {
    id: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
  payments: {
    amount: number;
    paidAt: string;
  }[];
};

const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);

const formatDate = (iso: string) =>
  new Intl.DateTimeFormat("es-CO", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));

function remainingReservationLabel(expiresAt: string | null): string | null {
  if (!expiresAt) return null;
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return null;
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return `Reserva activa · ${mins} min restantes`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `Reserva activa · ${hours} h ${rem} min` : `Reserva activa · ${hours} h`;
}

export default function PortalOrdersClient({
  customerName,
  channel,
}: {
  customerName: string;
  channel: OrderChannel;
}) {
  const router = useRouter();
  const [orders, setOrders] = useState<CustomerOrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerOrderDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasDetailOpenRef = useRef(false);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/portal/orders", { cache: "no-store" });
      if (res.status === 401) {
        router.replace("/");
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError("No pudimos cargar tus pedidos en este momento.");
        return;
      }
      setOrders((json.orders ?? []) as CustomerOrderSummary[]);
    } catch {
      setError("No pudimos conectar para consultar tus pedidos.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  const loadDetail = useCallback(
    async (orderId: string) => {
      setDetailLoading(true);
      setDetailError("");
      try {
        const res = await fetch(`/api/portal/orders/${orderId}`, { cache: "no-store" });
        if (res.status === 401) {
          router.replace("/");
          return;
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setDetailError("No pudimos abrir el detalle de este pedido.");
          return;
        }
        setDetail(json as CustomerOrderDetailResponse);
      } catch {
        setDetailError("No pudimos abrir el detalle de este pedido.");
      } finally {
        setDetailLoading(false);
      }
    },
    [router]
  );

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  useEffect(() => {
    if (!selectedId) {
      if (wasDetailOpenRef.current) {
        wasDetailOpenRef.current = false;
        lastTriggerRef.current?.focus();
      }
      return;
    }
    wasDetailOpenRef.current = true;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selectedId]);

  const channelLabel = formatOrderChannelLabel(channel);

  return (
    <div className="portal-orders-container">
      <section className="portal-orders-intro">
        <div className="portal-orders-intro-row">
          <div>
            <span className={`order-channel-badge ${channel}`}>{channelLabel}</span>
            <h1>Mis pedidos</h1>
            <p>{customerName}</p>
          </div>
          <Link href="/catalogo" className="portal-orders-catalog-link">
            <span>Ir al catálogo</span>
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </section>

      {error && (
        <div className="portal-alert-bar" role="alert">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="portal-orders-empty">Cargando tus pedidos…</div>
      ) : orders.length === 0 ? (
        <section className="portal-orders-empty">
          <div className="portal-orders-empty-icon" aria-hidden="true">
            <ShoppingBag />
          </div>
          <h2>Aún no tienes pedidos</h2>
          <p>Explora el catálogo y reserva las piezas que necesites para tu pedido.</p>
          <Link href="/catalogo" className="portal-submit-btn portal-orders-empty-cta">
            <span>Explorar catálogo</span>
            <ArrowRight aria-hidden="true" />
          </Link>
        </section>
      ) : (
        <section className="portal-orders-list" aria-label="Historial de pedidos">
          {orders.map((order) => {
            const reserveLabel =
              order.status === "pending_confirmation"
                ? remainingReservationLabel(order.reservationExpiresAt)
                : null;

            return (
              <button
                key={order.id}
                type="button"
                className="portal-order-card"
                onClick={(event) => {
                  lastTriggerRef.current = event.currentTarget;
                  setSelectedId(order.id);
                }}
              >
                <div className="portal-order-card-top">
                  <div>
                    <b>Pedido #{order.orderNumber}</b>
                    <small>{formatDate(order.createdAt)}</small>
                  </div>
                  <strong>{money(order.total)}</strong>
                </div>

                {order.productsSummary && (
                  <p className="portal-order-card-summary">
                    {order.itemsCount} {order.itemsCount === 1 ? "referencia" : "referencias"} ·{" "}
                    {order.productsSummary}
                  </p>
                )}

                <div className="portal-order-card-meta">
                  <span className={`order-status-pill status-${order.status}`}>
                    {formatCustomerOrderStatus(order.status)}
                  </span>
                  <span className={`order-pay-pill ${order.paymentStatus}`}>
                    {order.paymentStatus === "paid" ? "Pagado" : "Pago pendiente"}
                  </span>
                  {reserveLabel && (
                    <span className="order-reserve-pill">
                      <Clock3 aria-hidden="true" />
                      {reserveLabel}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </section>
      )}

      {/* Detalle del pedido del cliente */}
      {selectedId && (
        <div className="portal-sheet-overlay" onMouseDown={() => setSelectedId(null)}>
          <aside
            className="portal-cart-sheet portal-order-detail-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Detalle de tu pedido"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="portal-sheet-handle" aria-hidden="true">
              <span />
            </div>

            <header className="portal-cart-head">
              <div>
                <h2>{detail ? `Pedido #${detail.order.orderNumber}` : "Cargando pedido…"}</h2>
                {detail && <small>{formatDate(detail.order.createdAt)}</small>}
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                className="portal-sheet-close"
                aria-label="Cerrar detalle"
                onClick={() => setSelectedId(null)}
              >
                <X aria-hidden="true" />
              </button>
            </header>

            {detailError && (
              <div className="portal-sheet-error" role="alert">
                {detailError}
              </div>
            )}

            <div className="portal-cart-body portal-order-detail-body">
              {detailLoading || !detail ? (
                <div className="portal-orders-empty">Cargando detalle…</div>
              ) : (() => {
                const activeReserveLabel =
                  detail.order.status === "pending_confirmation"
                    ? remainingReservationLabel(detail.order.reservationExpiresAt)
                    : null;
                const canContactAtem =
                  detail.order.status === "pending_confirmation" && Boolean(activeReserveLabel);

                const whatsappUrl = canContactAtem
                  ? buildWhatsAppOrderUrl(process.env.NEXT_PUBLIC_ATEM_WHATSAPP_NUMBER, {
                      orderNumber: detail.order.orderNumber,
                      customerName: detail.order.customerName,
                      channel: detail.order.channel,
                      items: detail.items.map((item) => ({
                        name: item.name,
                        quantity: item.quantity,
                        unitPrice: item.unitPrice,
                        lineTotal: item.lineTotal,
                      })),
                      subtotal: detail.order.subtotal,
                      shipping: detail.order.shipping,
                      total: detail.order.total,
                    })
                  : null;

                return (
                  <>
                    <div className="portal-order-detail-badges">
                      <span className={`order-channel-badge ${detail.order.channel}`}>
                        {formatOrderChannelLabel(detail.order.channel)}
                      </span>
                      <span className={`order-status-pill status-${detail.order.status}`}>
                        {formatCustomerOrderStatus(detail.order.status)}
                      </span>
                    </div>

                    {activeReserveLabel ? (
                      <div className="orders-reserve-indicator status-pending_confirmation">
                        <Clock3 aria-hidden="true" />
                        <span>{activeReserveLabel}</span>
                      </div>
                    ) : detail.order.status === "confirmed" ||
                      detail.order.status === "preparing" ||
                      detail.order.status === "ready" ||
                      detail.order.status === "delivered" ? (
                      <div className="orders-reserve-indicator status-confirmed">
                        <Package aria-hidden="true" />
                        <span>
                          {formatCustomerOrderStatus(detail.order.status)} · Seguimiento activo
                        </span>
                      </div>
                    ) : (
                      <div className={`orders-reserve-indicator status-${detail.order.status}`}>
                        <Clock3 aria-hidden="true" />
                        <span>{formatCustomerOrderStatus(detail.order.status)}</span>
                      </div>
                    )}

                    <section className="portal-order-detail-section">
                      <h3>Productos</h3>
                      <ul className="orders-items-list">
                        {detail.items.map((item) => (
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
                    </section>

                    <section className="portal-order-detail-section orders-financial-summary">
                      <div>
                        <span>Subtotal</span>
                        <b>{money(detail.order.subtotal)}</b>
                      </div>
                      <div>
                        <span>Envío</span>
                        <b>{detail.order.shipping > 0 ? money(detail.order.shipping) : "Gratis"}</b>
                      </div>
                      <div className="total-row">
                        <span>Total</span>
                        <strong>{money(detail.order.total)}</strong>
                      </div>
                    </section>

                    {detail.payments.length > 0 && (
                      <section className="portal-order-detail-section">
                        <h3>Pagos confirmados</h3>
                        <ul className="orders-history-list">
                          {detail.payments.map((pay, idx) => (
                            <li key={`${pay.paidAt}-${idx}`} className="portal-order-payment-row">
                              <CheckCircle2 aria-hidden="true" />
                              <div>
                                <b>{money(pay.amount)}</b>
                                <small>{formatDate(pay.paidAt)}</small>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}

                    {whatsappUrl && (
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="portal-whatsapp-btn"
                      >
                        <MessageCircle aria-hidden="true" />
                        <span>Contactar a ATEM</span>
                      </a>
                    )}
                  </>
                );
              })()}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
