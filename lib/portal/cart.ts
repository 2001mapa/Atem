import "server-only";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { PortalChannel, PortalSession } from "@/lib/portal/session";

export type PortalCartItemDTO = {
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

export type PortalCartDTO = {
  id: string;
  orderNumber: number;
  channel: PortalChannel;
  items: PortalCartItemDTO[];
  subtotal: number;
  discount: number;
  shipping: number;
  total: number;
  expiresAt: string | null;
};

type CartRpcRow = {
  order_id: string;
  order_number: number | string;
  organization_id: string;
  customer_id: string;
  channel: PortalChannel;
  subtotal: number | string;
  discount_total: number | string;
  shipping_total: number | string;
  total: number | string;
  expires_at: string | null;
};

type OrderItemJoinRow = {
  product_id: string | null;
  sku_snapshot: string;
  name_snapshot: string;
  quantity: number;
  unit_price: number | string;
  line_total: number | string;
};

type ProductInfoRow = {
  id: string;
  image_url: string | null;
  wholesale_minimum: number;
  inventory_balances: { on_hand: number; reserved: number } | { on_hand: number; reserved: number }[] | null;
};

const RPC_ERROR_MAP: Record<string, { status: number; code: string }> = {
  PORTAL_SESSION_REQUIRED: { status: 401, code: "PORTAL_SESSION_REQUIRED" },
  INVALID_QUANTITY: { status: 400, code: "INVALID_QUANTITY" },
  WHOLESALE_MINIMUM_NOT_MET: { status: 400, code: "WHOLESALE_MINIMUM_NOT_MET" },
  PRODUCT_NOT_FOUND: { status: 404, code: "PRODUCT_NOT_FOUND" },
  INSUFFICIENT_STOCK: { status: 409, code: "INSUFFICIENT_STOCK" },
  RESERVATION_EXPIRED: { status: 409, code: "RESERVATION_EXPIRED" },
  CART_EMPTY: { status: 409, code: "CART_EMPTY" },
  CART_ALREADY_SUBMITTED: { status: 409, code: "CART_ALREADY_SUBMITTED" },
  CART_MISMATCH: { status: 409, code: "CART_MISMATCH" },
};

export function mapPortalRpcError(message: string | undefined): { status: number; code: string } {
  if (message) {
    for (const [key, mapped] of Object.entries(RPC_ERROR_MAP)) {
      if (message.includes(key)) return mapped;
    }
  }
  return { status: 500, code: "PORTAL_CART_ERROR" };
}

export async function loadPortalCart(session: PortalSession): Promise<PortalCartDTO> {
  const admin = createAdminSupabaseClient();

  const { data: cartData, error: cartError } = await admin.rpc("get_or_create_portal_cart", {
    p_portal_session_id: session.id,
  });

  if (cartError) {
    throw new Error(cartError.message);
  }

  const cartRow = (Array.isArray(cartData) ? cartData[0] : cartData) as CartRpcRow | undefined;
  if (!cartRow) {
    throw new Error("PORTAL_CART_ERROR");
  }

  const { data: itemRows, error: itemsError } = await admin
    .from("order_items")
    .select("product_id, sku_snapshot, name_snapshot, quantity, unit_price, line_total")
    .eq("order_id", cartRow.order_id)
    .order("name_snapshot", { ascending: true });

  if (itemsError) {
    throw new Error("PORTAL_CART_ERROR");
  }

  const typedItems = (itemRows ?? []) as OrderItemJoinRow[];
  const productIds = typedItems
    .map((item) => item.product_id)
    .filter((id): id is string => Boolean(id));

  const productMap = new Map<string, { imageUrl: string; available: number; wholesaleMinimum: number }>();

  if (productIds.length > 0) {
    const { data: prodRows, error: prodError } = await admin
      .from("products")
      .select("id, image_url, wholesale_minimum, inventory_balances(on_hand, reserved)")
      .eq("organization_id", session.organizationId)
      .in("id", productIds);

    if (prodError) {
      throw new Error("PORTAL_CART_ERROR");
    }

    for (const row of (prodRows ?? []) as ProductInfoRow[]) {
      const balance = Array.isArray(row.inventory_balances)
        ? row.inventory_balances[0]
        : row.inventory_balances;
      const available = Math.max(0, (balance?.on_hand ?? 0) - (balance?.reserved ?? 0));
      productMap.set(row.id, {
        imageUrl: row.image_url || "/products/aretes-aura.png",
        available,
        wholesaleMinimum: row.wholesale_minimum,
      });
    }
  }

  const items: PortalCartItemDTO[] = typedItems
    .filter((item): item is OrderItemJoinRow & { product_id: string } => Boolean(item.product_id))
    .map((item) => {
      const info = productMap.get(item.product_id);
      return {
        productId: item.product_id,
        sku: item.sku_snapshot,
        name: item.name_snapshot,
        imageUrl: info?.imageUrl ?? "/products/aretes-aura.png",
        quantity: item.quantity,
        unitPrice: Number(item.unit_price),
        lineTotal: Number(item.line_total),
        availableStock: info?.available ?? 0,
        wholesaleMinimum: session.channel === "wholesale" ? (info?.wholesaleMinimum ?? 1) : null,
      };
    });

  return {
    id: cartRow.order_id,
    orderNumber: Number(cartRow.order_number),
    channel: session.channel,
    items,
    subtotal: Number(cartRow.subtotal),
    discount: Number(cartRow.discount_total),
    shipping: Number(cartRow.shipping_total),
    total: Number(cartRow.total),
    expiresAt: cartRow.expires_at,
  };
}
