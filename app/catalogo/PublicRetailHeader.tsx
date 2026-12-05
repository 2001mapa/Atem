"use client";

import { ShoppingBag, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

export default function PublicRetailHeader() {
  const [cartCount, setCartCount] = useState(0);

  useEffect(() => {
    const onCount = (event: Event) => {
      const custom = event as CustomEvent<{ count?: number }>;
      setCartCount(Math.max(0, Number(custom.detail?.count ?? 0)));
    };
    window.addEventListener("atem:portal-cart-count", onCount);
    return () => window.removeEventListener("atem:portal-cart-count", onCount);
  }, []);

  const openCart = () => window.dispatchEvent(new CustomEvent("atem:open-portal-cart"));

  return (
    <>
      <header className="customer-catalog-header portal-nav-header portal-app-header">
        <Link href="/catalogo" className="portal-brand" aria-label="ATEM Catálogo Detal">
          <span className="portal-brand-emblem" aria-hidden="true" />
          <span className="portal-brand-copy"><b>ATEM</b><small>Oro laminado</small></span>
        </Link>
        <nav className="portal-nav" aria-label="Navegación del catálogo">
          <Link href="/catalogo" className="active" aria-current="page">Catálogo Detal</Link>
        </nav>
        <button type="button" className="portal-profile-trigger portal-public-cart-trigger" onClick={openCart}>
          <ShoppingBag aria-hidden="true" />
          <span>{cartCount > 0 ? `Carrito (${cartCount})` : "Carrito"}</span>
        </button>
      </header>
      <nav className="portal-mobile-bottom-nav portal-mobile-bottom-nav--public" aria-label="Navegación móvil">
        <Link href="/catalogo" className="active" aria-current="page">
          <Sparkles aria-hidden="true" /><span>Catálogo</span>
        </Link>
        <button type="button" className="portal-bottom-cart-btn" onClick={openCart}>
          <span className="portal-bottom-icon-wrap">
            <ShoppingBag aria-hidden="true" />
            {cartCount > 0 && <i className="portal-bottom-badge">{cartCount}</i>}
          </span>
          <span>Carrito</span>
        </button>
      </nav>
    </>
  );
}
