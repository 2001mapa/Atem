export type InventoryValuationProduct = {
  active: boolean;
  trackInventory?: boolean;
  onHand: number;
  reserved: number;
  cost: number;
  retailPrice: number;
  wholesalePrice: number;
};

export type InventorySummary = {
  totalCount: number;
  activeCount: number;
  availableUnits: number;
  reservedUnits: number;
  costCapital: number;
  retailPotentialValue: number;
  wholesalePotentialValue: number;
  retailPotentialGrossProfit: number;
  wholesalePotentialGrossProfit: number;
  lowStockCount: number;
};

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function safeNonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function safeNonNegativeMoney(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value;
}

export function computeAvailableUnits(onHand: number, reserved: number): number {
  return Math.max(0, safeNonNegativeInt(onHand) - safeNonNegativeInt(reserved));
}

/**
 * Calcula los indicadores de valoración del inventario disponible usando
 * únicamente productos activos con inventario rastreado y unidades disponibles
 * (on_hand - reserved, nunca negativas).
 */
export function computeInventorySummary(
  products: readonly InventoryValuationProduct[]
): InventorySummary {
  let activeCount = 0;
  let availableUnits = 0;
  let reservedUnits = 0;
  let costCapitalRaw = 0;
  let retailPotentialValueRaw = 0;
  let wholesalePotentialValueRaw = 0;
  let lowStockCount = 0;

  for (const product of products) {
    if (!product.active) continue;
    activeCount += 1;

    if (product.trackInventory === false) continue;

    const onHand = safeNonNegativeInt(product.onHand);
    const reserved = safeNonNegativeInt(product.reserved);
    const available = Math.max(0, onHand - reserved);
    const cost = safeNonNegativeMoney(product.cost);
    const retailPrice = safeNonNegativeMoney(product.retailPrice);
    const wholesalePrice = safeNonNegativeMoney(product.wholesalePrice);

    availableUnits += available;
    reservedUnits += reserved;
    costCapitalRaw += available * cost;
    retailPotentialValueRaw += available * retailPrice;
    wholesalePotentialValueRaw += available * wholesalePrice;

    if (available <= 2) lowStockCount += 1;
  }

  const costCapital = roundMoney(costCapitalRaw);
  const retailPotentialValue = roundMoney(retailPotentialValueRaw);
  const wholesalePotentialValue = roundMoney(wholesalePotentialValueRaw);
  const retailPotentialGrossProfit = roundMoney(retailPotentialValue - costCapital);
  const wholesalePotentialGrossProfit = roundMoney(wholesalePotentialValue - costCapital);

  return {
    totalCount: products.length,
    activeCount,
    availableUnits,
    reservedUnits,
    costCapital,
    retailPotentialValue,
    wholesalePotentialValue,
    retailPotentialGrossProfit,
    wholesalePotentialGrossProfit,
    lowStockCount,
  };
}
