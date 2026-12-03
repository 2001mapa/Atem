export type ProductInventorySnapshot = {
  active: boolean;
  onHand: number;
  reserved: number;
};

export type AdminProductPrimaryStatus =
  | "Publicado"
  | "Oculto manualmente"
  | "Agotado"
  | "Stock bajo";

export type AdminProductStatusInfo = {
  primary: AdminProductPrimaryStatus;
  tone: "published" | "hidden" | "out" | "low";
  hasReservations: boolean;
  available: number;
};

export function computeAvailableStock(onHand: number, reserved: number): number {
  return Math.max(0, Math.floor(onHand) - Math.floor(reserved));
}

/**
 * Un producto aparece en el catálogo privado únicamente cuando:
 * - active = true (decisión manual del administrador)
 * - available = on_hand - reserved > 0 (disponibilidad real)
 */
export function isProductVisibleInCatalog(product: ProductInventorySnapshot): boolean {
  if (!product.active) return false;
  return computeAvailableStock(product.onHand, product.reserved) > 0;
}

export function getAdminProductStatusInfo(
  product: ProductInventorySnapshot
): AdminProductStatusInfo {
  const available = computeAvailableStock(product.onHand, product.reserved);
  const hasReservations = product.reserved > 0;

  if (!product.active) {
    return { primary: "Oculto manualmente", tone: "hidden", hasReservations, available };
  }
  if (available === 0) {
    return { primary: "Agotado", tone: "out", hasReservations, available };
  }
  if (available <= 2) {
    return { primary: "Stock bajo", tone: "low", hasReservations, available };
  }
  return { primary: "Publicado", tone: "published", hasReservations, available };
}
