import { redirect } from "next/navigation";
import { Truck } from "lucide-react";
import { getPortalSession } from "@/lib/portal/session";
import { ATEM_ORGANIZATION_ID, getPortalAccessMode } from "@/lib/portal/access-mode";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import PortalCatalogClient, { type PortalCatalogProduct } from "./PortalCatalogClient";
import PortalShellHeader from "./PortalShellHeader";
import PublicRetailHeader from "./PublicRetailHeader";
import { resolveProductMinimum } from "@/lib/portal/pricing";
import { isCatalogProductVisibleForChannel } from "@/lib/portal/catalog-visibility";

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

export default async function CustomerCatalogPage() {
  const session = await getPortalSession();
  const accessMode = await getPortalAccessMode();
  if (!session && !accessMode.publicRetailEnabled) redirect("/");
  const isPublicRetail = !session && accessMode.publicRetailEnabled;
  const channel = session?.channel ?? "retail";
  const organizationId = session?.organizationId ?? ATEM_ORGANIZATION_ID;
  const admin = createAdminSupabaseClient();

  // Libera reservas vencidas antes de calcular stock disponible visible.
  await admin
    .rpc("release_expired_inventory_reservations", {
      p_organization_id: organizationId,
    })
    .then(
      () => undefined,
      () => undefined
    );

  let items: PortalCatalogProduct[] = [];
  let catalogError = false;

  if (channel === "retail") {
    const { data, error } = await admin
      .from("products")
      .select(
        "id, sku, name, description, image_url, retail_price, categories(name), inventory_balances(on_hand, reserved)"
      )
      .eq("organization_id", organizationId)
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
          imageUrl: product.image_url || null,
          categoryName: category?.name ?? "ATEM",
          price: Number(product.retail_price),
          available: Math.max(0, (balance?.on_hand ?? 0) - (balance?.reserved ?? 0)),
          wholesaleMinimum: null,
          tiers: [],
        };
      }).filter((item) =>
        isCatalogProductVisibleForChannel({
          channel: "retail",
          categoryName: item.categoryName,
          imageUrl: item.imageUrl,
          available: item.available,
        })
      );
    }
  } else {
    const { data, error } = await admin
      .from("products")
      .select(
        "id, sku, name, description, image_url, wholesale_price, wholesale_minimum, categories(name), inventory_balances(on_hand, reserved), product_price_tiers(channel, minimum_quantity, unit_price)"
      )
      .eq("organization_id", organizationId)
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
          imageUrl: product.image_url || null,
          categoryName: category?.name ?? "ATEM",
          price: Number(product.wholesale_price),
          available: Math.max(0, (balance?.on_hand ?? 0) - (balance?.reserved ?? 0)),
          wholesaleMinimum: resolveProductMinimum({
            channel: "wholesale",
            wholesaleMinimum: product.wholesale_minimum,
            tiers,
          }),
          tiers,
        };
      }).filter((item) =>
        isCatalogProductVisibleForChannel({
          channel: "wholesale",
          categoryName: item.categoryName,
          imageUrl: item.imageUrl,
          available: item.available,
        })
      );
    }
  }

  return (
    <main className="customer-catalog-page">
      {session ? (
        <PortalShellHeader
          customerName={session.customerName}
          channel={channel}
          customerPhone={session.customerPhone}
          customerEmail={session.customerEmail}
          expiresAt={session.expiresAt}
          canViewHistory={session.accessScope === "full"}
        />
      ) : (
        <PublicRetailHeader />
      )}

      {channel === "retail" && (
        <div className="portal-retail-banner">
          <Truck />
          <span>Envío gratis en pedidos desde $250.000</span>
        </div>
      )}

      <section className="customer-catalog-intro">
        <span className="kicker">{isPublicRetail ? "Catálogo Detal ATEM" : "Acceso privado verificado"}</span>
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
          <p>
            Ocurrió un problema temporal al consultar las referencias. Intenta recargar en unos
            segundos.
          </p>
        </section>
      ) : items.length === 0 ? (
        <section className="portal-empty-catalog">
          <p>Aún no hay referencias activas publicadas en este catálogo.</p>
        </section>
      ) : (
        <PortalCatalogClient channel={channel} initialProducts={items} hasSession={Boolean(session)} />
      )}
    </main>
  );
}
