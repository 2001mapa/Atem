"use client";

import {
  ArrowRight,
  Check,
  Clock3,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  clampQuantity,
  isQuantityInRange,
  resolveUnitPrice,
  type PriceTierOption,
} from "@/lib/portal/pricing";

export type PortalCatalogProduct = {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  imageUrl: string;
  categoryName: string;
  price: number;
  available: number;
  wholesaleMinimum: number | null;
  tiers: PriceTierOption[];
};

type CartItem = {
  productId: string;
  sku: string;
  name: string;
  imageUrl: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  availableStock: number;
  wholesaleMinimum: number | null;
};

type PortalCart = {
  id: string;
  orderNumber: number;
  channel: "retail" | "wholesale";
  items: CartItem[];
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  expiresAt: string | null;
};

type SubmittedOrder = {
  id: string;
  orderNumber: number;
  channel: "retail" | "wholesale";
  status: string;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  reservationExpiresAt: string;
};

const QUICK_BEAD_QUANTITIES = [50, 200, 300, 1000] as const;

const ERROR_MESSAGES: Record<string, string> = {
  PORTAL_SESSION_REQUIRED: "Tu sesión expiró. Abre nuevamente tu enlace de invitación.",
  INVALID_QUANTITY: "Ingresa una cantidad válida.",
  WHOLESALE_MINIMUM_NOT_MET: "La cantidad es menor al pedido mínimo mayorista.",
  PRODUCT_NOT_FOUND: "Esta referencia ya no está disponible.",
  INSUFFICIENT_STOCK: "No hay suficientes unidades disponibles para esa cantidad.",
  RESERVATION_EXPIRED: "Tu reserva de carrito venció. Vuelve a agregar las referencias.",
  CART_EMPTY: "Tu carrito está vacío.",
  CART_ALREADY_SUBMITTED: "Este pedido ya fue enviado anteriormente.",
  CART_MISMATCH: "Tu carrito cambió o se actualizó en otra pestaña. Revisa los artículos antes de enviar.",
  PORTAL_CART_ERROR: "No pudimos actualizar tu pedido. Intenta nuevamente.",
};

const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);

function remainingMinutes(expiresAt: string | null, nowMs: number): number | null {
  if (!expiresAt) return null;
  const diff = new Date(expiresAt).getTime() - nowMs;
  if (diff <= 0) return 0;
  return Math.ceil(diff / 60_000);
}

export default function PortalCatalogClient({
  channel,
  initialProducts,
}: {
  channel: "retail" | "wholesale";
  initialProducts: PortalCatalogProduct[];
}) {
  const router = useRouter();
  const [products, setProducts] = useState<PortalCatalogProduct[]>(initialProducts);
  const [cart, setCart] = useState<PortalCart | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [confirmedOrder, setConfirmedOrder] = useState<SubmittedOrder | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Cantidades seleccionadas por tarjeta antes de confirmar con el servidor
  const [draftQty, setDraftQty] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const p of initialProducts) {
      initial[p.id] = channel === "wholesale" ? Math.max(1, p.wholesaleMinimum ?? 1) : 1;
    }
    return initial;
  });

  useEffect(() => {
    setProducts(initialProducts);
  }, [initialProducts]);

  // Sincroniza stock disponible desde la respuesta autoritativa del carrito
  const applyCartResponse = useCallback((nextCart: PortalCart) => {
    setCart(nextCart);
    if (nextCart.items.length > 0) {
      const stockMap = new Map(nextCart.items.map((item) => [item.productId, item.availableStock]));
      const qtyMap = new Map(nextCart.items.map((item) => [item.productId, item.quantity]));
      setProducts((prev) =>
        prev.map((p) => (stockMap.has(p.id) ? { ...p, available: stockMap.get(p.id)! } : p))
      );
      setDraftQty((prev) => {
        const next = { ...prev };
        for (const [productId, quantity] of qtyMap.entries()) {
          next[productId] = quantity;
        }
        return next;
      });
    }
  }, []);

  const loadCart = useCallback(async () => {
    try {
      const res = await fetch("/api/portal/cart", { cache: "no-store" });
      if (res.status === 401) {
        router.replace("/");
        return;
      }
      if (!res.ok) return;
      const json = await res.json();
      if (json.cart) {
        applyCartResponse(json.cart as PortalCart);
      }
    } catch {
      // Mantiene el catálogo navegable si falla la carga inicial del carrito.
    }
  }, [applyCartResponse, router]);

  useEffect(() => {
    void loadCart();
  }, [loadCart]);

  // Actualiza el contador de tiempo restante de la reserva cada 30 segundos
  useEffect(() => {
    if (!cart?.expiresAt) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [cart?.expiresAt]);

  // Bloquea scroll del body cuando el bottom sheet o confirmación están abiertos
  useEffect(() => {
    if (!cartOpen && !confirmedOrder) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [cartOpen, confirmedOrder]);

  const cartItemByProduct = useMemo(() => {
    const map = new Map<string, CartItem>();
    for (const item of cart?.items ?? []) {
      map.set(item.productId, item);
    }
    return map;
  }, [cart]);

  const totalUnits = useMemo(
    () => (cart?.items ?? []).reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const upsertItem = async (productId: string, quantity: number) => {
    setBusyProductId(productId);
    setError("");
    try {
      const res = await fetch("/api/portal/cart/items", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId, quantity }),
      });
      if (res.status === 401) {
        router.replace("/");
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "PORTAL_CART_ERROR";
        setError(ERROR_MESSAGES[code] ?? ERROR_MESSAGES.PORTAL_CART_ERROR);
        if (code === "INSUFFICIENT_STOCK" || code === "RESERVATION_EXPIRED") {
          router.refresh();
          await loadCart();
        }
        return;
      }
      if (json.cart) {
        applyCartResponse(json.cart as PortalCart);
      }
    } catch {
      setError(ERROR_MESSAGES.PORTAL_CART_ERROR);
    } finally {
      setBusyProductId(null);
    }
  };

  const removeItem = async (productId: string) => {
    setBusyProductId(productId);
    setError("");
    try {
      const res = await fetch(`/api/portal/cart/items/${productId}`, { method: "DELETE" });
      if (res.status === 401) {
        router.replace("/");
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "PORTAL_CART_ERROR";
        setError(ERROR_MESSAGES[code] ?? ERROR_MESSAGES.PORTAL_CART_ERROR);
        return;
      }
      if (json.cart) {
        applyCartResponse(json.cart as PortalCart);
      }
      if (typeof json.availableStock === "number") {
        setProducts((prev) =>
          prev.map((p) => (p.id === productId ? { ...p, available: json.availableStock } : p))
        );
      }
      const target = products.find((p) => p.id === productId);
      if (target) {
        const minQty = channel === "wholesale" ? Math.max(1, target.wholesaleMinimum ?? 1) : 1;
        setDraftQty((prev) => ({ ...prev, [productId]: minQty }));
      }
      router.refresh();
    } catch {
      setError(ERROR_MESSAGES.PORTAL_CART_ERROR);
    } finally {
      setBusyProductId(null);
    }
  };

  const submitOrder = async () => {
    if (!cart || cart.items.length === 0) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/portal/cart/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: cart.id }),
      });
      if (res.status === 401) {
        router.replace("/");
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "PORTAL_CART_ERROR";
        setError(ERROR_MESSAGES[code] ?? ERROR_MESSAGES.PORTAL_CART_ERROR);
        if (
          code === "INSUFFICIENT_STOCK" ||
          code === "RESERVATION_EXPIRED" ||
          code === "CART_EMPTY" ||
          code === "CART_MISMATCH"
        ) {
          router.refresh();
          await loadCart();
        }
        return;
      }
      setConfirmedOrder(json.order as SubmittedOrder);
      setCartOpen(false);
      setCart(null);
      router.refresh();
    } catch {
      setError(ERROR_MESSAGES.PORTAL_CART_ERROR);
    } finally {
      setSubmitting(false);
    }
  };

  const minsLeft = remainingMinutes(cart?.expiresAt ?? null, nowMs);
  const reservationExpired = Boolean(cart && cart.items.length > 0 && minsLeft === 0);
  const anyOperationBusy = Boolean(busyProductId) || submitting;

  return (
    <>
      {error && (
        <div className="portal-alert-bar" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setError("")}>
            <X />
          </button>
        </div>
      )}

      <section className="customer-product-grid">
        {products.map((product) => {
          const minQty = channel === "wholesale" ? Math.max(1, product.wholesaleMinimum ?? 1) : 1;
          const inCart = cartItemByProduct.get(product.id);
          const selectedQty = draftQty[product.id] ?? inCart?.quantity ?? minQty;
          const maxForOrder = product.available + (inCart?.quantity ?? 0);
          const isBeadsWholesale = channel === "wholesale" && minQty >= 50;
          const previewUnitPrice = resolveUnitPrice({
            channel,
            basePrice: product.price,
            quantity: selectedQty,
            tiers: product.tiers,
          });
          const isBusy = busyProductId === product.id;
          const outOfStock = maxForOrder < minQty;
          const validQty = isQuantityInRange(selectedQty, minQty, maxForOrder);

          return (
            <article key={product.id} className="portal-product-card">
              <div className="customer-product-image">
                <img src={product.imageUrl} alt={product.name} />
                {product.available === 0 && !inCart ? (
                  <span className="out-of-stock">Agotado</span>
                ) : product.available > 0 && product.available <= 2 ? (
                  <span>Quedan {product.available} unidades</span>
                ) : null}
              </div>

              <div className="customer-product-copy">
                <small>
                  {product.categoryName} · {product.sku}
                </small>
                <h2>{product.name}</h2>
                {product.description && <p>{product.description}</p>}

                <div className="customer-price-row">
                  <b>{money(previewUnitPrice)}</b>
                  {channel === "wholesale" && product.wholesaleMinimum ? (
                    <span>Mín. {product.wholesaleMinimum} und.</span>
                  ) : (
                    <span className="portal-stock-label">
                      {product.available > 0 ? `${product.available} disponibles` : "Sin stock"}
                    </span>
                  )}
                </div>

                {channel === "wholesale" && (
                  <div className="portal-wholesale-stock">
                    {product.available > 0 ? `${product.available} disponibles` : "Sin stock"}
                  </div>
                )}

                {channel === "wholesale" && product.tiers.length > 0 && (
                  <div className="portal-tiers" aria-label="Escalas por volumen">
                    {product.tiers.map((tier) => (
                      <div key={tier.minQty}>
                        <span>{tier.minQty}+ und.</span>
                        <b>{money(tier.unitPrice)}</b>
                      </div>
                    ))}
                  </div>
                )}

                {isBeadsWholesale && (
                  <div className="portal-quick-qty" role="group" aria-label="Cantidades rápidas">
                    {QUICK_BEAD_QUANTITIES.map((qty) => (
                      <button
                        type="button"
                        key={qty}
                        className={selectedQty === qty ? "active" : ""}
                        disabled={isBusy || qty > maxForOrder}
                        onClick={() => setDraftQty((prev) => ({ ...prev, [product.id]: qty }))}
                      >
                        {qty.toLocaleString("es-CO")}
                      </button>
                    ))}
                  </div>
                )}

                <div className="portal-card-controls">
                  <div className="portal-qty-stepper">
                    <button
                      type="button"
                      aria-label={`Disminuir cantidad de ${product.name}`}
                      disabled={isBusy || outOfStock || selectedQty <= minQty}
                      onClick={() =>
                        setDraftQty((prev) => ({
                          ...prev,
                          [product.id]: Math.max(minQty, selectedQty - 1),
                        }))
                      }
                    >
                      <Minus />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      aria-label={`Cantidad de ${product.name}`}
                      min={minQty}
                      max={Math.max(minQty, maxForOrder)}
                      value={selectedQty}
                      disabled={anyOperationBusy || outOfStock}
                      onChange={(event) => {
                        const next = Number.parseInt(event.target.value, 10);
                        if (Number.isNaN(next)) return;
                        setDraftQty((prev) => ({
                          ...prev,
                          [product.id]: clampQuantity(next, minQty, maxForOrder),
                        }));
                      }}
                    />
                    <button
                      type="button"
                      aria-label={`Aumentar cantidad de ${product.name}`}
                      disabled={anyOperationBusy || outOfStock || selectedQty >= maxForOrder}
                      onClick={() =>
                        setDraftQty((prev) => ({
                          ...prev,
                          [product.id]: clampQuantity(selectedQty + 1, minQty, maxForOrder),
                        }))
                      }
                    >
                      <Plus />
                    </button>
                  </div>

                  <button
                    type="button"
                    className="portal-add-btn"
                    disabled={anyOperationBusy || outOfStock || !validQty}
                    onClick={() => void upsertItem(product.id, selectedQty)}
                  >
                    <ShoppingBag />
                    <span>
                      {outOfStock
                        ? "Agotado"
                        : isBusy
                          ? "Reservando…"
                          : inCart
                            ? inCart.quantity === selectedQty
                              ? `${inCart.quantity} en pedido`
                              : `Actualizar (${selectedQty})`
                            : minQty > 1
                              ? `Agregar ${selectedQty}`
                              : "Agregar"}
                    </span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </section>

      {/* Indicador flotante del carrito */}
      <button
        type="button"
        className={`portal-cart-fab ${totalUnits > 0 ? "visible" : ""}`}
        onClick={() => setCartOpen(true)}
        aria-label="Abrir carrito de pedido"
      >
        <span className="portal-cart-fab-icon">
          <ShoppingBag />
          <i>{totalUnits}</i>
        </span>
        <div className="portal-cart-fab-info">
          <small>
            {cart?.items.length ?? 0}{" "}
            {(cart?.items.length ?? 0) === 1 ? "referencia" : "referencias"}
            {reservationExpired
              ? " · Reserva vencida"
              : minsLeft !== null && minsLeft > 0
                ? ` · ~${minsLeft} min`
                : ""}
          </small>
          <b>{money(cart?.total ?? 0)}</b>
        </div>
        <span className="portal-cart-fab-cta">
          Ver pedido <ArrowRight />
        </span>
      </button>

      {/* Drawer / Bottom Sheet del carrito */}
      {cartOpen && (
        <div className="portal-sheet-overlay" onMouseDown={() => setCartOpen(false)}>
          <aside
            className="portal-cart-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Tu pedido ATEM"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="portal-sheet-handle" aria-hidden="true">
              <span />
            </div>
            <header className="portal-cart-head">
              <div>
                <h2>Tu pedido</h2>
                <small>
                  {cart?.items.length ?? 0}{" "}
                  {(cart?.items.length ?? 0) === 1 ? "referencia" : "referencias"}
                  {reservationExpired
                    ? " · Reserva vencida"
                    : minsLeft !== null && minsLeft > 0
                      ? ` · Stock reservado ~${minsLeft} min`
                      : ""}
                </small>
              </div>
              <button
                type="button"
                className="portal-sheet-close"
                aria-label="Cerrar carrito"
                onClick={() => setCartOpen(false)}
              >
                <X />
              </button>
            </header>

            {error && (
              <div className="portal-sheet-error" role="alert">
                {error}
              </div>
            )}

            <div className="portal-cart-body">
              {!cart || cart.items.length === 0 ? (
                <div className="portal-cart-empty">
                  <ShoppingBag />
                  <h3>Tu carrito está vacío</h3>
                  <p>Agrega las piezas que necesitas para reservar existencias.</p>
                </div>
              ) : (
                cart.items.map((item) => {
                  const minQty = channel === "wholesale" ? Math.max(1, item.wholesaleMinimum ?? 1) : 1;
                  const maxForItem = item.availableStock + item.quantity;
                  const itemBusy = busyProductId === item.productId;
                  return (
                    <div className="portal-cart-item" key={item.productId}>
                      <img src={item.imageUrl} alt={item.name} />
                      <div className="portal-cart-item-info">
                        <b>{item.name}</b>
                        <small>
                          {item.sku} · {money(item.unitPrice)} c/u
                        </small>
                        <strong>{money(item.lineTotal)}</strong>
                        <div className="portal-cart-item-actions">
                          <div className="portal-qty-stepper compact">
                            <button
                              type="button"
                              aria-label={`Disminuir ${item.name}`}
                              disabled={itemBusy || item.quantity <= minQty}
                              onClick={() => void upsertItem(item.productId, item.quantity - 1)}
                            >
                              <Minus />
                            </button>
                            <span>{item.quantity}</span>
                            <button
                              type="button"
                              aria-label={`Aumentar ${item.name}`}
                              disabled={itemBusy || item.quantity >= maxForItem}
                              onClick={() => void upsertItem(item.productId, item.quantity + 1)}
                            >
                              <Plus />
                            </button>
                          </div>
                          <button
                            type="button"
                            className="portal-remove-btn"
                            disabled={itemBusy}
                            onClick={() => void removeItem(item.productId)}
                          >
                            <Trash2 /> Eliminar
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {cart && cart.items.length > 0 && (
              <footer className="portal-cart-footer">
                {channel === "retail" && (
                  <div className="portal-cart-shipping-note">
                    <Truck />
                    <span>
                      {cart.shipping === 0
                        ? "Tu pedido incluye envío gratis"
                        : `Envío estimado: ${money(cart.shipping)} (gratis desde $250.000)`}
                    </span>
                  </div>
                )}
                {reservationExpired ? (
                  <div className="portal-cart-timer expired" role="alert">
                    <Clock3 />
                    <span>Reserva vencida. Actualiza tu carrito para comprobar disponibilidad.</span>
                    <button
                      type="button"
                      className="portal-refresh-cart-btn"
                      onClick={() => {
                        setError("");
                        router.refresh();
                        void loadCart();
                      }}
                    >
                      Actualizar
                    </button>
                  </div>
                ) : (
                  minsLeft !== null &&
                  minsLeft > 0 && (
                    <div className="portal-cart-timer">
                      <Clock3 />
                      <span>Reserva temporal activa (~{minsLeft} min restantes)</span>
                    </div>
                  )
                )}
                <div className="portal-cart-totals">
                  <span>
                    Subtotal <b>{money(cart.subtotal)}</b>
                  </span>
                  {channel === "retail" && (
                    <span>
                      Envío <b>{cart.shipping === 0 ? "Gratis" : money(cart.shipping)}</b>
                    </span>
                  )}
                  <strong>
                    Total <b>{money(cart.total)}</b>
                  </strong>
                </div>
                <button
                  type="button"
                  className="portal-submit-btn"
                  disabled={submitting || Boolean(busyProductId) || reservationExpired}
                  onClick={() => void submitOrder()}
                >
                  {submitting ? (
                    "Enviando pedido…"
                  ) : (
                    <>
                      Enviar pedido <ArrowRight />
                    </>
                  )}
                </button>
              </footer>
            )}
          </aside>
        </div>
      )}

      {/* Modal de confirmación de pedido enviado */}
      {confirmedOrder && (
        <div className="portal-sheet-overlay" onMouseDown={() => setConfirmedOrder(null)}>
          <section
            className="portal-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Pedido enviado a ATEM"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="portal-confirm-icon">
              <Check />
            </div>
            <span className="kicker">Pedido recibido</span>
            <h2>Pedido #{confirmedOrder.orderNumber}</h2>
            <p>
              Tu pedido por <b>{money(confirmedOrder.total)}</b> fue enviado a ATEM y quedó{" "}
              <b>pendiente de confirmación</b>.
            </p>
            <div className="portal-confirm-note">
              <Clock3 />
              <span>
                Tus unidades quedan reservadas durante 24 horas mientras el equipo de ATEM confirma
                tu pedido.
              </span>
            </div>
            <button
              type="button"
              className="portal-submit-btn"
              onClick={() => setConfirmedOrder(null)}
            >
              Volver al catálogo
            </button>
          </section>
        </div>
      )}
    </>
  );
}
