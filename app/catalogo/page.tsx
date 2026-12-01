import { redirect } from "next/navigation";
import { Truck } from "lucide-react";
import { getPortalSession } from "@/lib/portal/session";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type PriceTier = {
  channel: "retail" | "wholesale";
  minimum_quantity: number;
  unit_price: number | string;
};

type BalanceRow = {
  on_hand: number;
  reserved: number;
};

type CategoryRow = {
  name: string;
};

type PortalProduct = {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  imageUrl: string;
  categoryName: string;
  price: number;
  available: number;
  wholesaleMinimum: number | null;
  tiers: { minQty: number; unitPrice: number }[];
};

const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);

export default async function CustomerCatalogPage() {
  const session = await getPortalSession();
  if (!session) redirect("/");

  const channel = session.channel;
  const admin = createAdminSupabaseClient();

  let items: PortalProduct[] = [];
  let catalogError = false;

  if (channel === "retail") {
    const { data, error } = await admin
      .from("products")
      .select(
        "id, sku, name, description, image_url, retail_price, categories(name), inventory_balances(on_hand, reserved)"
      )
      .eq("organization_id", session.organizationId)
      .eq("active", true)
      .order("created_at", { ascending: false });

    if (error) {
      catalogError = true;
    } else {
      items = (data ?? []).map((product) => {
        const balance = (
          Array.isArray(product.inventory_balances)
            ? product.inventory_balances[0]
            : product.inventory_balances
        ) as BalanceRow | null;
        const category = (
          Array.isArray(product.categories) ? product.categories[0] : product.categories
        ) as CategoryRow | null;
        return {
          id: product.id,
          sku: product.sku,
          name: product.name,
          description: product.description,
          imageUrl: product.image_url || "/products/aretes-aura.png",
          categoryName: category?.name ?? "ATEM",
          price: Number(product.retail_price),
          available: Math.max(0, (balance?.on_hand ?? 0) - (balance?.reserved ?? 0)),
          wholesaleMinimum: null,
          tiers: [],
        };
      });
    }
  } else {
    const { data, error } = await admin
      .from("products")
      .select(
        "id, sku, name, description, image_url, wholesale_price, wholesale_minimum, categories(name), inventory_balances(on_hand, reserved), product_price_tiers(channel, minimum_quantity, unit_price)"
      )
      .eq("organization_id", session.organizationId)
      .eq("active", true)
      .order("created_at", { ascending: false });

    if (error) {
      catalogError = true;
    } else {
      items = (data ?? []).map((product) => {
        const balance = (
          Array.isArray(product.inventory_balances)
            ? product.inventory_balances[0]
            : product.inventory_balances
        ) as BalanceRow | null;
        const category = (
          Array.isArray(product.categories) ? product.categories[0] : product.categories
        ) as CategoryRow | null;
        const rawTiers = (Array.isArray(product.product_price_tiers)
          ? product.product_price_tiers
          : []) as PriceTier[];
        const tiers = rawTiers
          .filter((tier) => tier.channel === "wholesale")
          .sort((a, b) => a.minimum_quantity - b.minimum_quantity)
          .map((tier) => ({
            minQty: tier.minimum_quantity,
            unitPrice: Number(tier.unit_price),
          }));

        return {
          id: product.id,
          sku: product.sku,
          name: product.name,
          description: product.description,
          imageUrl: product.image_url || "/products/aretes-aura.png",
          categoryName: category?.name ?? "ATEM",
          price: Number(product.wholesale_price),
          available: Math.max(0, (balance?.on_hand ?? 0) - (balance?.reserved ?? 0)),
          wholesaleMinimum: product.wholesale_minimum,
          tiers,
        };
      });
    }
  }

  return (
    <main className="customer-catalog-page">
      <header className="customer-catalog-header">
        <div className="portal-brand">
          <span className="portal-brand-emblem" />
          <span>
            <b>ATEM</b>
            <small>Oro laminado</small>
          </span>
        </div>
        <div className="customer-session-badge">
          <span>Hola, {session.customerName}</span>
          <b>{channel === "retail" ? "Precios al detal" : "Precios mayoristas"}</b>
        </div>
      </header>

      {channel === "retail" && (
        <div className="portal-retail-banner">
          <Truck />
          <span>Envío gratis en pedidos desde $250.000</span>
        </div>
      )}

      <section className="customer-catalog-intro">
        <span className="kicker">Acceso privado verificado</span>
        <h1>{channel === "retail" ? "Joyas que viven contigo" : "Catálogo para tu negocio"}</h1>
        <p>
          {channel === "retail"
            ? "Encuentra piezas seleccionadas en oro laminado con precios al detal."
            : "Compra con precios mayoristas, mínimos y condiciones por volumen."}
        </p>
      </section>

      {catalogError ? (
        <section className="portal-empty-catalog portal-catalog-error" role="alert">
          <h2>No pudimos cargar el catálogo en este momento</h2>
          <p>Ocurrió un problema temporal al consultar las referencias. Intenta recargar en unos segundos.</p>
        </section>
      ) : items.length === 0 ? (
        <section className="portal-empty-catalog">
          <p>Aún no hay referencias activas publicadas en este catálogo.</p>
        </section>
      ) : (
        <section className="customer-product-grid">
          {items.map((product) => (
            <article key={product.id}>
              <div className="customer-product-image">
                <img src={product.imageUrl} alt={product.name} />
                {product.available === 0 ? (
                  <span className="out-of-stock">Agotado</span>
                ) : product.available <= 2 ? (
                  <span>Solo quedan {product.available}</span>
                ) : null}
              </div>
              <div className="customer-product-copy">
                <small>
                  {product.categoryName} · {product.sku}
                </small>
                <h2>{product.name}</h2>
                {product.description && <p>{product.description}</p>}
                <div className="customer-price-row">
                  <b>{money(product.price)}</b>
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
              </div>
            </article>
          ))}
        </section>
      )}
    </main>
  );
}
