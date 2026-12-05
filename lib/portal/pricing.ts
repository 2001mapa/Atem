export type PriceTierOption = {
  minQty: number;
  unitPrice: number;
};

export const WHOLESALE_CART_MINIMUM_UNITS = 4;

/**
 * Los productos corrientes se pueden combinar desde una unidad para completar
 * el mínimo global del carrito mayorista. Las referencias con escalas de
 * volumen conservan su mínimo propio (por ejemplo, balines desde 12 unidades).
 */
export function resolveProductMinimum(params: {
  channel: "retail" | "wholesale";
  wholesaleMinimum?: number | null;
  tiers?: readonly PriceTierOption[];
}): number {
  if (params.channel === "retail" || !params.tiers?.length) return 1;
  return Math.max(1, Math.trunc(params.wholesaleMinimum ?? params.tiers[0].minQty));
}

export function wholesaleCartUnitsRemaining(totalUnits: number): number {
  return Math.max(0, WHOLESALE_CART_MINIMUM_UNITS - Math.max(0, Math.trunc(totalUnits)));
}

/**
 * Selecciona el precio unitario vigente para una cantidad dada.
 * - Para retail siempre devuelve el precio base (retail_price).
 * - Para wholesale elige la escala con el mayor minQty <= quantity,
 *   o el precio base mayorista si ninguna escala aplica.
 * El cálculo autoritativo siempre se repite en PostgreSQL.
 */
export function resolveUnitPrice(params: {
  channel: "retail" | "wholesale";
  basePrice: number;
  quantity: number;
  tiers?: readonly PriceTierOption[];
}): number {
  const { channel, basePrice, quantity, tiers = [] } = params;
  if (channel === "retail" || quantity <= 0 || tiers.length === 0) {
    return basePrice;
  }

  let bestTier: PriceTierOption | null = null;
  for (const tier of tiers) {
    if (tier.minQty <= quantity && (!bestTier || tier.minQty > bestTier.minQty)) {
      bestTier = tier;
    }
  }

  return bestTier ? bestTier.unitPrice : basePrice;
}

export function calculateRetailShipping(channel: "retail" | "wholesale", subtotal: number): number {
  if (channel === "retail" && subtotal > 0 && subtotal < 250000) {
    return 12000;
  }
  return 0;
}

/**
 * Limita una cantidad entera dentro del rango permitido [minQty, maxQty].
 * Si maxQty < minQty (sin stock suficiente para el mínimo), devuelve minQty.
 */
export function clampQuantity(value: number, minQty: number, maxQty: number): number {
  const safeMin = Math.max(1, Math.trunc(minQty));
  if (!Number.isFinite(value)) return safeMin;
  const intValue = Math.trunc(value);
  if (maxQty < safeMin) return safeMin;
  return Math.min(Math.trunc(maxQty), Math.max(safeMin, intValue));
}

/**
 * Verifica si una cantidad es un entero válido dentro del rango [minQty, maxQty].
 */
export function isQuantityInRange(quantity: number, minQty: number, maxQty: number): boolean {
  const safeMin = Math.max(1, Math.trunc(minQty));
  return (
    Number.isInteger(quantity) &&
    maxQty >= safeMin &&
    quantity >= safeMin &&
    quantity <= Math.trunc(maxQty)
  );
}
