"use client";

import {
  ArrowRight,
  Check,
  Clock3,
  Eye,
  ImageIcon,
  Maximize2,
  MessageCircle,
  Minus,
  Plus,
  Phone,
  ShoppingBag,
  Trash2,
  Truck,
  User,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  buildWhatsAppOrderUrl,
  formatOrderChannelLabel,
} from "@/lib/orders/whatsapp";
import {
  clampQuantity,
  isQuantityInRange,
  resolveProductMinimum,
  resolveUnitPrice,
  wholesaleCartUnitsRemaining,
  type PriceTierOption,
} from "@/lib/portal/pricing";
import {
  closeProductDetailState,
  getScarcityLabel,
  handleProductDetailEscape,
  INITIAL_PRODUCT_DETAIL_STATE,
  openProductDetailState,
  openProductLightboxState,
  resolveActiveTierMinQty,
  type ProductDetailUiState,
} from "@/lib/portal/product-detail";

export type PortalCatalogProduct = {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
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
  imageUrl: string | null;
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

type SubmittedOrderItem = {
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

type SubmittedOrder = {
  id: string;
  orderNumber: number;
  customerName?: string;
  channel: "retail" | "wholesale";
  status: string;
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  reservationExpiresAt: string;
  items?: SubmittedOrderItem[];
  whatsappUrl?: string | null;
};

const QUICK_BEAD_QUANTITIES = [50, 200, 300, 1000] as const;

const ERROR_MESSAGES: Record<string, string> = {
  PORTAL_SESSION_REQUIRED: "Tu sesión expiró. Abre nuevamente tu enlace de invitación.",
  INVALID_QUANTITY: "Ingresa una cantidad válida.",
  WHOLESALE_MINIMUM_NOT_MET: "El pedido mayorista requiere mínimo 4 unidades en total.",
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
  hasSession,
}: {
  channel: "retail" | "wholesale";
  initialProducts: PortalCatalogProduct[];
  hasSession: boolean;
}) {
  const router = useRouter();
  const [products, setProducts] = useState<PortalCatalogProduct[]>(initialProducts);
  const [selectedCategory, setSelectedCategory] = useState<string>("Todas");
  const [cart, setCart] = useState<PortalCart | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [redirectingToWhatsApp, setRedirectingToWhatsApp] = useState(false);
  const [error, setError] = useState("");
  const [confirmedOrder, setConfirmedOrder] = useState<SubmittedOrder | null>(null);
  const [sessionReady, setSessionReady] = useState(hasSession);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [identityName, setIdentityName] = useState("");
  const [identityPhone, setIdentityPhone] = useState("");
  const [identityPending, setIdentityPending] = useState(false);
  const [identityError, setIdentityError] = useState("");
  const pendingCartActionRef = useRef<{ productId: string; quantity: number } | null>(null);
  const [detailState, setDetailState] = useState<ProductDetailUiState>(
    INITIAL_PRODUCT_DETAIL_STATE
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const redirectTimerRef = useRef<number | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const lastDetailTriggerRef = useRef<HTMLElement | null>(null);
  const detailCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const lightboxCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasDetailOpenRef = useRef(false);

  useEffect(() => {
    if (hasSession) setSessionReady(true);
  }, [hasSession]);

  const openProductDetail = useCallback((productId: string, trigger?: HTMLElement | null) => {
    lastDetailTriggerRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setDetailState(openProductDetailState(productId));
  }, []);

  const closeProductDetail = useCallback(() => {
    setDetailState(closeProductDetailState());
  }, []);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) window.clearTimeout(redirectTimerRef.current);
      if (fallbackTimerRef.current !== null) window.clearTimeout(fallbackTimerRef.current);
    };
  }, []);

  // Cantidades seleccionadas por tarjeta antes de confirmar con el servidor
  const [draftQty, setDraftQty] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const p of initialProducts) {
      initial[p.id] = resolveProductMinimum({
        channel,
        wholesaleMinimum: p.wholesaleMinimum,
        tiers: p.tiers,
      });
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
    if (!sessionReady) return;
    try {
      const res = await fetch("/api/portal/cart", { cache: "no-store" });
      if (res.status === 401) {
        setSessionReady(false);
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
  }, [applyCartResponse, sessionReady]);

  useEffect(() => {
    void loadCart();
  }, [loadCart]);

  // Actualiza el contador de tiempo restante de la reserva cada 30 segundos
  useEffect(() => {
    if (!cart?.expiresAt) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [cart?.expiresAt]);

  const detailProduct = useMemo(
    () => (detailState.productId ? products.find((p) => p.id === detailState.productId) ?? null : null),
    [detailState.productId, products]
  );

  // Bloquea scroll del body cuando el carrito, detalle, lightbox o confirmación están abiertos
  useEffect(() => {
    if (!cartOpen && !confirmedOrder && !detailProduct && !detailState.lightboxOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [cartOpen, confirmedOrder, detailProduct, detailState.lightboxOpen]);

  // Cierre accesible con Escape (prioridad: lightbox -> detalle -> carrito)
  useEffect(() => {
    if (!detailProduct && !detailState.lightboxOpen && !cartOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (detailState.lightboxOpen || detailProduct) {
        event.preventDefault();
        setDetailState((prev) => handleProductDetailEscape(prev));
      } else if (cartOpen) {
        event.preventDefault();
        setCartOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cartOpen, detailProduct, detailState.lightboxOpen]);

  // Gestión de foco al abrir/cerrar el detalle y el lightbox
  useEffect(() => {
    if (detailState.lightboxOpen) {
      lightboxCloseBtnRef.current?.focus();
      return;
    }
    if (detailProduct) {
      wasDetailOpenRef.current = true;
      detailCloseBtnRef.current?.focus();
      return;
    }
    if (wasDetailOpenRef.current) {
      wasDetailOpenRef.current = false;
      lastDetailTriggerRef.current?.focus();
    }
  }, [detailProduct, detailState.lightboxOpen]);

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
  const wholesaleUnitsLeft = channel === "wholesale" ? wholesaleCartUnitsRemaining(totalUnits) : 0;

  const performUpsertItem = async (productId: string, quantity: number) => {
    setBusyProductId(productId);
    setError("");
    try {
      const res = await fetch("/api/portal/cart/items", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId, quantity }),
      });
      if (res.status === 401) {
        setSessionReady(false);
        pendingCartActionRef.current = { productId, quantity };
        setIdentityOpen(true);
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

  const upsertItem = async (productId: string, quantity: number) => {
    if (!sessionReady && channel === "retail") {
      pendingCartActionRef.current = { productId, quantity };
      setIdentityError("");
      setIdentityOpen(true);
      return;
    }
    await performUpsertItem(productId, quantity);
  };

  const identifyRetailCustomer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (identityPending) return;
    setIdentityPending(true);
    setIdentityError("");
    try {
      const response = await fetch("/api/portal/retail/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fullName: identityName, phone: identityPhone }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = result.error === "WHOLESALE_CUSTOMER_USE_INVITATION"
          ? "Este WhatsApp pertenece a un cliente mayorista. Entra con el enlace enviado por ATEM."
          : result.error === "CUSTOMER_INACTIVE"
            ? "Este acceso está inactivo. Comunícate con ATEM."
            : "Revisa tu nombre y número de WhatsApp e intenta nuevamente.";
        setIdentityError(message);
        return;
      }
      setSessionReady(true);
      setIdentityOpen(false);
      const pendingAction = pendingCartActionRef.current;
      pendingCartActionRef.current = null;
      if (pendingAction) await performUpsertItem(pendingAction.productId, pendingAction.quantity);
      router.refresh();
    } catch {
      setIdentityError("No pudimos guardar tus datos. Intenta nuevamente.");
    } finally {
      setIdentityPending(false);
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
        const minQty = resolveProductMinimum({
          channel,
          wholesaleMinimum: target.wholesaleMinimum,
          tiers: target.tiers,
        });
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
    if (!cart || cart.items.length === 0 || submitting || redirectingToWhatsApp) return;
    if (channel === "wholesale" && wholesaleUnitsLeft > 0) {
      setError(
        `Agrega ${wholesaleUnitsLeft} ${wholesaleUnitsLeft === 1 ? "unidad" : "unidades"} más para completar el mínimo mayorista de 4.`
      );
      setCartOpen(true);
      return;
    }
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

      const submitted = json.order as SubmittedOrder;
      const whatsappUrl = buildWhatsAppOrderUrl(process.env.NEXT_PUBLIC_ATEM_WHATSAPP_NUMBER, {
        orderNumber: submitted.orderNumber,
        customerName: submitted.customerName || "Cliente ATEM",
        channel: submitted.channel,
        items: (submitted.items ?? []).map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: item.lineTotal,
        })),
        subtotal: submitted.subtotal,
        shipping: submitted.shipping,
        total: submitted.total,
      });

      setConfirmedOrder({ ...submitted, whatsappUrl });
      setCartOpen(false);
      setCart(null);
      router.refresh();

      if (whatsappUrl) {
        setRedirectingToWhatsApp(true);
        if (redirectTimerRef.current !== null) window.clearTimeout(redirectTimerRef.current);
        if (fallbackTimerRef.current !== null) window.clearTimeout(fallbackTimerRef.current);

        redirectTimerRef.current = window.setTimeout(() => {
          window.location.assign(whatsappUrl);
        }, 700);

        // Si el navegador no navegó después del retraso, habilita el botón manual "Continuar a WhatsApp".
        fallbackTimerRef.current = window.setTimeout(() => {
          setRedirectingToWhatsApp(false);
        }, 2000);
      }
    } catch {
      setError(ERROR_MESSAGES.PORTAL_CART_ERROR);
    } finally {
      setSubmitting(false);
    }
  };

  const categories = useMemo(() => {
    const unique = Array.from(new Set(products.map((p) => p.categoryName).filter(Boolean)));
    return unique;
  }, [products]);

  const visibleProducts = useMemo(() => {
    if (selectedCategory === "Todas") return products;
    return products.filter((p) => p.categoryName === selectedCategory);
  }, [products, selectedCategory]);

  // Sincroniza el contador del carrito y permite abrirlo desde la barra inferior móvil
  useEffect(() => {
    const count = (cart?.items ?? []).reduce((sum, item) => sum + item.quantity, 0);
    window.dispatchEvent(new CustomEvent("atem:portal-cart-count", { detail: { count } }));
  }, [cart]);

  useEffect(() => {
    const onOpenCart = () => setCartOpen(true);
    window.addEventListener("atem:open-portal-cart", onOpenCart);
    if (typeof window !== "undefined" && window.location.hash === "#carrito") {
      setCartOpen(true);
    }
    return () => window.removeEventListener("atem:open-portal-cart", onOpenCart);
  }, []);

  const minsLeft = remainingMinutes(cart?.expiresAt ?? null, nowMs);
  const reservationExpired = Boolean(cart && cart.items.length > 0 && minsLeft === 0);
  const anyOperationBusy = Boolean(busyProductId) || submitting || redirectingToWhatsApp;

  return (
    <>
      {identityOpen && (
        <div className="portal-sheet-overlay" onMouseDown={() => !identityPending && setIdentityOpen(false)}>
          <form
            className="portal-retail-identity"
            role="dialog"
            aria-modal="true"
            aria-labelledby="retail-identity-title"
            onSubmit={identifyRetailCustomer}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button type="button" className="portal-sheet-close" aria-label="Cerrar" onClick={() => setIdentityOpen(false)}>
              <X aria-hidden="true" />
            </button>
            <span className="kicker">Antes de agregar tu pedido</span>
            <h2 id="retail-identity-title">¿A nombre de quién lo guardamos?</h2>
            <p>Solo necesitamos estos datos una vez en este dispositivo.</p>
            <label>
              Nombre o negocio
              <span className="portal-retail-identity__input"><User aria-hidden="true" /><input autoFocus required minLength={2} maxLength={120} autoComplete="name" value={identityName} onChange={(e) => setIdentityName(e.target.value)} placeholder="Tu nombre o negocio" /></span>
            </label>
            <label>
              WhatsApp
              <span className="portal-retail-identity__input"><Phone aria-hidden="true" /><input required inputMode="tel" autoComplete="tel" value={identityPhone} onChange={(e) => setIdentityPhone(e.target.value)} placeholder="300 000 0000" /></span>
            </label>
            {identityError && <div className="access-alert access-alert--error" role="alert">{identityError}</div>}
            <button type="submit" className="access-btn-primary" disabled={identityPending || identityName.trim().length < 2 || !identityPhone.trim()}>
              <span>{identityPending ? "Guardando…" : "Continuar con mi pedido"}</span><ArrowRight aria-hidden="true" />
            </button>
            <small>Tus datos se usarán para identificar tus pedidos en ATEM.</small>
          </form>
        </div>
      )}
      {error && (
        <div className="portal-alert-bar" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setError("")}>
            <X />
          </button>
        </div>
      )}

      {categories.length > 1 && (
        <div className="portal-category-bar" role="tablist" aria-label="Filtrar por categoría">
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === "Todas"}
            className={`portal-category-pill ${selectedCategory === "Todas" ? "active" : ""}`}
            onClick={() => setSelectedCategory("Todas")}
          >
            Todas ({products.length})
          </button>
          {categories.map((cat) => {
            const count = products.filter((p) => p.categoryName === cat).length;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                className={`portal-category-pill ${active ? "active" : ""}`}
                onClick={() => setSelectedCategory(cat)}
              >
                {cat} ({count})
              </button>
            );
          })}
        </div>
      )}

      <section className="customer-product-grid">
        {visibleProducts.map((product) => {
          const minQty = resolveProductMinimum({
            channel,
            wholesaleMinimum: product.wholesaleMinimum,
            tiers: product.tiers,
          });
          const inCart = cartItemByProduct.get(product.id);
          const selectedQty = draftQty[product.id] ?? inCart?.quantity ?? minQty;
          const maxForOrder = product.available + (inCart?.quantity ?? 0);
          const lowestTierPrice =
            product.tiers.length > 0
              ? Math.min(...product.tiers.map((tier) => tier.unitPrice))
              : null;
          const previewUnitPrice = resolveUnitPrice({
            channel,
            basePrice: product.price,
            quantity: selectedQty,
            tiers: product.tiers,
          });
          const activeTierMinQty = resolveActiveTierMinQty({
            channel,
            quantity: selectedQty,
            tiers: product.tiers,
          });
          const scarcityLabel = getScarcityLabel(product.available);
          const isBusy = busyProductId === product.id;
          const outOfStock = maxForOrder < minQty;
          const validQty = isQuantityInRange(selectedQty, minQty, maxForOrder);
          const addButtonLabel = outOfStock
            ? "Agotado"
            : isBusy
              ? "Reservando…"
              : inCart
                ? inCart.quantity === selectedQty
                  ? `${inCart.quantity} en pedido`
                  : `Actualizar ${selectedQty}`
                : minQty > 1
                  ? `Agregar ${selectedQty}`
                  : "Agregar";
          const isLongAddLabel = addButtonLabel.length >= 11;

          return (
            <article key={product.id} className="portal-product-card">
              <div className="customer-product-image">
                <button
                  type="button"
                  className="portal-card-media-trigger"
                  aria-label={`Ver producto ${product.name}`}
                  onClick={(event) => openProductDetail(product.id, event.currentTarget)}
                >
                  {product.imageUrl ? (
                    <img src={product.imageUrl} alt={product.name} />
                  ) : (
                    <div className="portal-image-placeholder" aria-label="Imagen próximamente">
                      <ImageIcon aria-hidden="true" />
                      <span>Imagen próximamente</span>
                    </div>
                  )}
                  <span className="portal-card-media-scrim" aria-hidden="true" />
                  <span className="portal-card-media-cue" aria-hidden="true">
                    <Eye />
                    <span className="portal-card-media-cue-label">Ver producto</span>
                  </span>
                </button>
                {product.available === 0 && !inCart ? (
                  <span className="portal-stock-badge out-of-stock">Agotado</span>
                ) : scarcityLabel ? (
                  <span className="portal-stock-badge">{scarcityLabel}</span>
                ) : null}
              </div>

              <div className="customer-product-copy">
                <small>
                  {product.categoryName} · {product.sku}
                </small>
                <h2>
                  <button
                    type="button"
                    className="portal-card-title-trigger"
                    onClick={(event) => openProductDetail(product.id, event.currentTarget)}
                  >
                    {product.name}
                  </button>
                </h2>
                {product.description && (
                  <p className="portal-card-description">{product.description}</p>
                )}

                <div className="customer-price-row">
                  <b>{money(previewUnitPrice)}</b>
                  {channel === "wholesale" && minQty > 1 ? (
                    <span>Mín. {minQty} und.</span>
                  ) : (
                    <span className="portal-stock-label">
                      {product.available > 0 ? `${product.available} disponibles` : "Sin stock"}
                    </span>
                  )}
                </div>

                {channel === "wholesale" && minQty > 1 && (
                  <div className="portal-wholesale-stock">
                    {product.available > 0 ? `${product.available} disponibles` : "Sin stock"}
                  </div>
                )}

                {channel === "wholesale" && product.tiers.length > 0 && (
                  <>
                    <div className="portal-tiers portal-tiers--card" aria-label="Precios por volumen">
                      {product.tiers.map((tier) => (
                        <div
                          key={tier.minQty}
                          className={activeTierMinQty === tier.minQty ? "is-active" : undefined}
                        >
                          <span>{tier.minQty}+</span>
                          <b>{money(tier.unitPrice)}</b>
                        </div>
                      ))}
                    </div>
                    {lowestTierPrice !== null && (
                      <div className="portal-tiers-mobile-summary">
                        <span>Desde {money(lowestTierPrice)}</span>
                        <button
                          type="button"
                          onClick={(event) => openProductDetail(product.id, event.currentTarget)}
                        >
                          Ver escalas
                        </button>
                      </div>
                    )}
                  </>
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
                    className={`portal-add-btn${isLongAddLabel ? " is-long-label" : ""}`}
                    disabled={anyOperationBusy || outOfStock || !validQty}
                    onClick={() => void upsertItem(product.id, selectedQty)}
                  >
                    <ShoppingBag />
                    <span>{addButtonLabel}</span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </section>

      {/* Modal / Bottom Sheet de detalle de producto */}
      {detailProduct && (() => {
        const minQty = resolveProductMinimum({
          channel,
          wholesaleMinimum: detailProduct.wholesaleMinimum,
          tiers: detailProduct.tiers,
        });
        const inCart = cartItemByProduct.get(detailProduct.id);
        const selectedQty = draftQty[detailProduct.id] ?? inCart?.quantity ?? minQty;
        const maxForOrder = detailProduct.available + (inCart?.quantity ?? 0);
        const isBeadsWholesale =
          channel === "wholesale" && (detailProduct.tiers.length > 0 || minQty >= 50);
        const detailQuickQuantities: readonly number[] =
          detailProduct.tiers.length > 0
            ? detailProduct.tiers.map((tier) => tier.minQty)
            : QUICK_BEAD_QUANTITIES;
        const previewUnitPrice = resolveUnitPrice({
          channel,
          basePrice: detailProduct.price,
          quantity: selectedQty,
          tiers: detailProduct.tiers,
        });
        const activeTierMinQty = resolveActiveTierMinQty({
          channel,
          quantity: selectedQty,
          tiers: detailProduct.tiers,
        });
        const scarcityLabel = getScarcityLabel(detailProduct.available);
        const isBusy = busyProductId === detailProduct.id;
        const outOfStock = maxForOrder < minQty;
        const validQty = isQuantityInRange(selectedQty, minQty, maxForOrder);

        return (
          <div className="portal-detail-overlay" onMouseDown={closeProductDetail}>
            <section
              className="portal-detail-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="portal-detail-title"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="portal-sheet-handle" aria-hidden="true">
                <span />
              </div>

              <button
                ref={detailCloseBtnRef}
                type="button"
                className="portal-detail-close"
                aria-label="Cerrar detalle del producto"
                onClick={closeProductDetail}
              >
                <X />
              </button>

              <div className="portal-detail-layout">
                <div className="portal-detail-media">
                  {detailProduct.imageUrl ? (
                    <button
                      type="button"
                      className="portal-detail-image-btn"
                      aria-label={`Ampliar fotografía de ${detailProduct.name}`}
                      onClick={() => setDetailState((prev) => openProductLightboxState(prev))}
                    >
                      <img src={detailProduct.imageUrl} alt={detailProduct.name} />
                      <span className="portal-detail-zoom-hint" aria-hidden="true">
                        <Maximize2 />
                        <span>Ampliar</span>
                      </span>
                    </button>
                  ) : (
                    <div className="portal-image-placeholder" aria-label="Imagen próximamente">
                      <ImageIcon aria-hidden="true" />
                      <span>Imagen próximamente</span>
                    </div>
                  )}
                </div>

                <div className="portal-detail-info">
                  <div className="portal-detail-scroll">
                    <div className="portal-detail-meta">
                      <span>{detailProduct.categoryName}</span>
                      <span aria-hidden="true">·</span>
                      <span>Ref. {detailProduct.sku}</span>
                    </div>

                    <h2 id="portal-detail-title" className="portal-detail-title">
                      {detailProduct.name}
                    </h2>

                    <div className="portal-detail-price-box">
                      <div className="portal-detail-price-row">
                        <strong>{money(previewUnitPrice)}</strong>
                        {channel === "wholesale" && minQty > 1 ? (
                          <span className="portal-detail-min-pill">
                            Mín. {minQty} und.
                          </span>
                        ) : null}
                      </div>

                      <div className="portal-detail-availability">
                        <span className="portal-detail-stock">
                          {detailProduct.available > 0
                            ? `${detailProduct.available} disponibles`
                            : "Sin stock"}
                        </span>
                        {detailProduct.available === 0 && !inCart ? (
                          <span className="portal-detail-scarcity out">Agotado</span>
                        ) : scarcityLabel ? (
                          <span className="portal-detail-scarcity">{scarcityLabel}</span>
                        ) : null}
                      </div>
                    </div>

                    {detailProduct.description && (
                      <div className="portal-detail-description">
                        <p>{detailProduct.description}</p>
                      </div>
                    )}

                    {channel === "wholesale" && detailProduct.tiers.length > 0 && (
                      <div className="portal-detail-section">
                        <h3>Escalas por volumen</h3>
                        <div className="portal-tiers portal-tiers--detail" aria-label="Escalas por volumen">
                          {detailProduct.tiers.map((tier) => (
                            <div
                              key={tier.minQty}
                              className={activeTierMinQty === tier.minQty ? "is-active" : undefined}
                            >
                              <span>{tier.minQty.toLocaleString("es-CO")}+ und.</span>
                              <b>{money(tier.unitPrice)}</b>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {isBeadsWholesale && (
                      <div className="portal-detail-section">
                        <h3>Cantidades rápidas</h3>
                        <div className="portal-quick-qty" role="group" aria-label="Cantidades rápidas">
                          {detailQuickQuantities.map((qty) => (
                            <button
                              type="button"
                              key={qty}
                              className={selectedQty === qty ? "active" : ""}
                              disabled={isBusy || qty > maxForOrder}
                              onClick={() =>
                                setDraftQty((prev) => ({ ...prev, [detailProduct.id]: qty }))
                              }
                            >
                              {qty.toLocaleString("es-CO")}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="portal-detail-cta">
                    <div className="portal-card-controls">
                      <div className="portal-qty-stepper">
                        <button
                          type="button"
                          aria-label={`Disminuir cantidad de ${detailProduct.name}`}
                          disabled={isBusy || outOfStock || selectedQty <= minQty}
                          onClick={() =>
                            setDraftQty((prev) => ({
                              ...prev,
                              [detailProduct.id]: Math.max(minQty, selectedQty - 1),
                            }))
                          }
                        >
                          <Minus />
                        </button>
                        <input
                          type="number"
                          inputMode="numeric"
                          aria-label={`Cantidad de ${detailProduct.name}`}
                          min={minQty}
                          max={Math.max(minQty, maxForOrder)}
                          value={selectedQty}
                          disabled={anyOperationBusy || outOfStock}
                          onChange={(event) => {
                            const next = Number.parseInt(event.target.value, 10);
                            if (Number.isNaN(next)) return;
                            setDraftQty((prev) => ({
                              ...prev,
                              [detailProduct.id]: clampQuantity(next, minQty, maxForOrder),
                            }));
                          }}
                        />
                        <button
                          type="button"
                          aria-label={`Aumentar cantidad de ${detailProduct.name}`}
                          disabled={anyOperationBusy || outOfStock || selectedQty >= maxForOrder}
                          onClick={() =>
                            setDraftQty((prev) => ({
                              ...prev,
                              [detailProduct.id]: clampQuantity(
                                selectedQty + 1,
                                minQty,
                                maxForOrder
                              ),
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
                        onClick={() => void upsertItem(detailProduct.id, selectedQty)}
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
                </div>
              </div>
            </section>
          </div>
        );
      })()}

      {/* Lightbox de fotografía ampliada */}
      {detailProduct && detailState.lightboxOpen && detailProduct.imageUrl && (
        <div
          className="portal-lightbox-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Fotografía ampliada de ${detailProduct.name}`}
          onMouseDown={() => setDetailState((prev) => handleProductDetailEscape(prev))}
        >
          <button
            ref={lightboxCloseBtnRef}
            type="button"
            className="portal-lightbox-close"
            aria-label="Cerrar fotografía ampliada"
            onClick={() => setDetailState((prev) => handleProductDetailEscape(prev))}
          >
            <X />
          </button>
          <div
            className="portal-lightbox-stage"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <img src={detailProduct.imageUrl} alt={detailProduct.name} />
          </div>
        </div>
      )}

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
                  const product = products.find((candidate) => candidate.id === item.productId);
                  const minQty = resolveProductMinimum({
                    channel,
                    wholesaleMinimum: item.wholesaleMinimum,
                    tiers: product?.tiers,
                  });
                  const maxForItem = item.availableStock + item.quantity;
                  const itemBusy = busyProductId === item.productId;
                  return (
                    <div className="portal-cart-item" key={item.productId}>
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt={item.name} />
                      ) : (
                        <div className="portal-cart-placeholder" aria-label="Imagen próximamente">
                          <ImageIcon aria-hidden="true" />
                        </div>
                      )}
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
                {channel === "wholesale" && (
                  <div
                    className={`portal-cart-minimum ${wholesaleUnitsLeft === 0 ? "complete" : ""}`}
                    role={wholesaleUnitsLeft > 0 ? "status" : undefined}
                  >
                    <ShoppingBag />
                    <span>
                      {wholesaleUnitsLeft > 0
                        ? `Mínimo mayorista: 4 unidades. Agrega ${wholesaleUnitsLeft} más.`
                        : "Mínimo mayorista completo: 4 unidades o más."}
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
                  disabled={
                    submitting ||
                    Boolean(busyProductId) ||
                    reservationExpired ||
                    (channel === "wholesale" && wholesaleUnitsLeft > 0)
                  }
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

      {/* Confirmación compacta tras guardar el pedido */}
      {confirmedOrder && (
        <div
          className="portal-sheet-overlay"
          onMouseDown={() => {
            if (!redirectingToWhatsApp) setConfirmedOrder(null);
          }}
        >
          <section
            className="portal-confirm-modal portal-confirm-modal--compact"
            role="dialog"
            aria-modal="true"
            aria-label={`Pedido #${confirmedOrder.orderNumber} recibido`}
            aria-busy={redirectingToWhatsApp}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="portal-confirm-icon" aria-hidden="true">
              <Check />
            </div>

            <span className={`portal-confirm-badge ${confirmedOrder.channel}`}>
              Pedido recibido · {formatOrderChannelLabel(confirmedOrder.channel)}
            </span>

            <h2>Pedido #{confirmedOrder.orderNumber}</h2>
            <strong className="portal-confirm-total">{money(confirmedOrder.total)}</strong>
            <p className="portal-confirm-reserve">Reserva activa por 24 horas</p>

            {confirmedOrder.whatsappUrl ? (
              <>
                <p className="portal-confirm-status" role="status">
                  {redirectingToWhatsApp
                    ? "Abriendo WhatsApp para enviarlo a ATEM…"
                    : "Listo para enviar por WhatsApp a ATEM."}
                </p>
                <a
                  href={confirmedOrder.whatsappUrl}
                  aria-disabled={redirectingToWhatsApp}
                  className={`portal-whatsapp-btn ${redirectingToWhatsApp ? "is-busy" : ""}`}
                  onClick={(event) => {
                    if (redirectingToWhatsApp) {
                      event.preventDefault();
                    }
                  }}
                >
                  <MessageCircle aria-hidden="true" />
                  <span>Continuar a WhatsApp</span>
                </a>
                <small className="portal-confirm-reassurance">
                  El pedido ya quedó guardado aunque cierres WhatsApp.
                </small>
              </>
            ) : (
              <>
                <p className="portal-confirm-status" role="status">
                  Tu pedido ya fue recibido por ATEM.
                </p>
                <button
                  type="button"
                  className="portal-confirm-secondary"
                  onClick={() => setConfirmedOrder(null)}
                >
                  Volver al catálogo
                </button>
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
