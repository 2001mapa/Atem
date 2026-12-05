"use client";

import {
  ArrowRight,
  ClipboardList,
  LogOut,
  Mail,
  Phone,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatSessionAccessLabel } from "@/lib/invitations/expiration";
import type { PortalChannel } from "@/lib/portal/session";

export type PortalShellHeaderProps = {
  customerName: string;
  channel: PortalChannel;
  customerPhone: string | null;
  customerEmail: string | null;
  expiresAt: string | null;
  canViewHistory?: boolean;
};

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "A";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getFirstName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "Cliente";
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

export default function PortalShellHeader({
  customerName,
  channel,
  customerPhone,
  customerEmail,
  expiresAt,
  canViewHistory = true,
}: PortalShellHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isCatalog = pathname === "/catalogo";
  const isOrders = pathname === "/catalogo/pedidos" || pathname.startsWith("/catalogo/pedidos/");

  const [profileOpen, setProfileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [cartCount, setCartCount] = useState(0);

  const profileTriggerRef = useRef<HTMLButtonElement | null>(null);
  const profileCloseRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  const channelLabel = channel === "retail" ? "Cliente Detal" : "Cliente Mayorista";
  const initials = getInitials(customerName);
  const firstName = getFirstName(customerName);
  const accessStatusLabel = formatSessionAccessLabel(expiresAt);

  useEffect(() => {
    const onCount = (event: Event) => {
      const custom = event as CustomEvent<{ count?: number }>;
      setCartCount(Math.max(0, Number(custom.detail?.count ?? 0)));
    };
    window.addEventListener("atem:portal-cart-count", onCount);
    return () => window.removeEventListener("atem:portal-cart-count", onCount);
  }, []);

  useEffect(() => {
    if (!profileOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        profileTriggerRef.current?.focus();
      }
      return;
    }

    wasOpenRef.current = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    profileCloseRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setProfileOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [profileOpen]);

  const handleOpenCartFromNav = useCallback(() => {
    if (isCatalog) {
      window.dispatchEvent(new CustomEvent("atem:open-portal-cart"));
    } else {
      router.push("/catalogo#carrito");
    }
  }, [isCatalog, router]);

  const handleLogout = useCallback(async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");
    try {
      const response = await fetch("/api/portal/logout", { method: "POST" });
      if (!response.ok) {
        setLogoutError("No pudimos cerrar la sesión. Intenta nuevamente.");
        setLoggingOut(false);
        return;
      }
      window.location.assign("/");
    } catch {
      setLogoutError("No pudimos cerrar la sesión. Intenta nuevamente.");
      setLoggingOut(false);
    }
  }, [loggingOut]);

  return (
    <>
      <header className="customer-catalog-header portal-nav-header portal-app-header">
        <Link href="/catalogo" className="portal-brand" aria-label="ATEM Catálogo">
          <span className="portal-brand-emblem" aria-hidden="true" />
          <span className="portal-brand-copy">
            <b>ATEM</b>
            <small>Oro laminado</small>
          </span>
        </Link>

        <nav className="portal-nav" aria-label="Navegación del portal">
          <Link
            href="/catalogo"
            className={isCatalog ? "active" : ""}
            aria-current={isCatalog ? "page" : undefined}
          >
            Catálogo
          </Link>
          {canViewHistory && <Link
            href="/catalogo/pedidos"
            className={isOrders ? "active" : ""}
            aria-current={isOrders ? "page" : undefined}
          >
            Mis pedidos
          </Link>}
        </nav>

        <button
          ref={profileTriggerRef}
          type="button"
          className="portal-profile-trigger"
          aria-haspopup="dialog"
          aria-expanded={profileOpen}
          aria-label={`Abrir perfil de ${customerName}`}
          onClick={() => setProfileOpen(true)}
        >
          <span className="portal-profile-text">
            <span className="portal-profile-greeting">Hola, {firstName}</span>
            <span className={`portal-profile-channel ${channel}`}>{channelLabel}</span>
          </span>
          <span className="portal-avatar" aria-hidden="true">
            {initials}
          </span>
        </button>
      </header>

      {/* Navegación inferior estilo aplicación móvil (<= 640px) */}
      <nav className="portal-mobile-bottom-nav" aria-label="Navegación móvil del portal">
        <Link
          href="/catalogo"
          className={isCatalog ? "active" : ""}
          aria-current={isCatalog ? "page" : undefined}
        >
          <Sparkles aria-hidden="true" />
          <span>Catálogo</span>
        </Link>

        <button
          type="button"
          className="portal-bottom-cart-btn"
          onClick={handleOpenCartFromNav}
          aria-label={cartCount > 0 ? `Abrir carrito (${cartCount} unidades)` : "Abrir carrito"}
        >
          <span className="portal-bottom-icon-wrap">
            <ShoppingBag aria-hidden="true" />
            {cartCount > 0 && <i className="portal-bottom-badge">{cartCount}</i>}
          </span>
          <span>Carrito</span>
        </button>

        {canViewHistory && <Link
          href="/catalogo/pedidos"
          className={isOrders ? "active" : ""}
          aria-current={isOrders ? "page" : undefined}
        >
          <ClipboardList aria-hidden="true" />
          <span>Pedidos</span>
        </Link>}

        <button
          type="button"
          className={profileOpen ? "active" : ""}
          aria-haspopup="dialog"
          aria-expanded={profileOpen}
          onClick={() => setProfileOpen(true)}
        >
          <User aria-hidden="true" />
          <span>Perfil</span>
        </button>
      </nav>

      {/* Drawer / Sheet de Perfil del cliente */}
      {profileOpen && (
        <div
          className="portal-sheet-overlay"
          onMouseDown={() => setProfileOpen(false)}
        >
          <aside
            className="portal-cart-sheet portal-profile-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="portal-profile-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="portal-sheet-handle" aria-hidden="true">
              <span />
            </div>

            <header className="portal-cart-head">
              <div>
                <h2 id="portal-profile-title">Tu perfil</h2>
                <small>Acceso privado de cliente</small>
              </div>
              <button
                ref={profileCloseRef}
                type="button"
                className="portal-sheet-close"
                aria-label="Cerrar perfil"
                onClick={() => setProfileOpen(false)}
              >
                <X aria-hidden="true" />
              </button>
            </header>

            <div className="portal-cart-body portal-profile-body">
              <div className="portal-profile-hero">
                <span className="portal-avatar portal-avatar-lg" aria-hidden="true">
                  {initials}
                </span>
                <div className="portal-profile-identity">
                  <small>Hola,</small>
                  <strong>{customerName}</strong>
                  <span className={`order-channel-badge ${channel}`}>{channelLabel}</span>
                </div>
              </div>

              <section className="portal-profile-card" aria-label="Datos de acceso">
                <div className="portal-profile-row">
                  <ShieldCheck aria-hidden="true" />
                  <div>
                    <span>Estado de acceso</span>
                    <b>Sesión privada activa · {accessStatusLabel}</b>
                  </div>
                </div>

                {customerPhone && (
                  <div className="portal-profile-row">
                    <Phone aria-hidden="true" />
                    <div>
                      <span>Teléfono</span>
                      <b>{customerPhone}</b>
                    </div>
                  </div>
                )}

                {customerEmail && (
                  <div className="portal-profile-row">
                    <Mail aria-hidden="true" />
                    <div>
                      <span>Correo</span>
                      <b>{customerEmail}</b>
                    </div>
                  </div>
                )}
              </section>

              <p className="portal-profile-channel-note">
                Tu canal autorizado ({channelLabel}) está vinculado a tu invitación y define las
                tarifas visibles en el catálogo.
              </p>

              <div className="portal-profile-actions">
                {canViewHistory && <Link
                  href="/catalogo/pedidos"
                  className="portal-profile-orders-link"
                  onClick={() => setProfileOpen(false)}
                >
                  <span className="portal-profile-orders-copy">
                    <ClipboardList aria-hidden="true" />
                    <span>
                      <b>Historial de pedidos</b>
                      <small>Consulta reservas activas y compras anteriores</small>
                    </span>
                  </span>
                  <ArrowRight aria-hidden="true" />
                </Link>}

                {logoutError && (
                  <p className="portal-sheet-error" role="alert">
                    {logoutError}
                  </p>
                )}

                <button
                  type="button"
                  className="portal-logout-btn"
                  disabled={loggingOut}
                  onClick={handleLogout}
                >
                  <LogOut aria-hidden="true" />
                  <span>{loggingOut ? "Cerrando sesión…" : "Cerrar sesión del portal"}</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
