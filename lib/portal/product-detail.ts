import type { PriceTierOption } from "./pricing.ts";

export type ProductDetailUiState = {
  productId: string | null;
  lightboxOpen: boolean;
};

export const INITIAL_PRODUCT_DETAIL_STATE: ProductDetailUiState = {
  productId: null,
  lightboxOpen: false,
};

export function openProductDetailState(productId: string): ProductDetailUiState {
  return { productId, lightboxOpen: false };
}

export function closeProductDetailState(): ProductDetailUiState {
  return { productId: null, lightboxOpen: false };
}

export function openProductLightboxState(state: ProductDetailUiState): ProductDetailUiState {
  if (!state.productId) return state;
  return { ...state, lightboxOpen: true };
}

/**
 * Al presionar Escape:
 * - Si el lightbox está abierto, cierra primero el lightbox y conserva el detalle abierto.
 * - Si solo el detalle está abierto, cierra el detalle.
 */
export function handleProductDetailEscape(state: ProductDetailUiState): ProductDetailUiState {
  if (state.lightboxOpen) {
    return { ...state, lightboxOpen: false };
  }
  if (state.productId) {
    return { productId: null, lightboxOpen: false };
  }
  return state;
}

/**
 * Etiqueta de escasez para la vista de detalle y tarjetas.
 */
export function getScarcityLabel(available: number): "Última unidad" | "Últimas 2 unidades" | null {
  if (available === 1) return "Última unidad";
  if (available === 2) return "Últimas 2 unidades";
  return null;
}

/**
 * Devuelve el minQty de la escala mayorista activa para la cantidad seleccionada,
 * o null si aplica el precio base o el canal es detal.
 */
export function resolveActiveTierMinQty(params: {
  channel: "retail" | "wholesale";
  quantity: number;
  tiers: readonly PriceTierOption[];
}): number | null {
  const { channel, quantity, tiers } = params;
  if (channel !== "wholesale" || quantity <= 0 || tiers.length === 0) {
    return null;
  }

  let bestMinQty: number | null = null;
  for (const tier of tiers) {
    if (tier.minQty <= quantity && (bestMinQty === null || tier.minQty > bestMinQty)) {
      bestMinQty = tier.minQty;
    }
  }
  return bestMinQty;
}
