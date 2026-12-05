import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateRetailShipping,
  clampQuantity,
  isQuantityInRange,
  resolveProductMinimum,
  resolveUnitPrice,
  WHOLESALE_CART_MINIMUM_UNITS,
  wholesaleCartUnitsRemaining,
} from "./pricing.ts";

test("retail starts at 1 and wholesale combines ordinary products to a global minimum of 4", () => {
  assert.equal(WHOLESALE_CART_MINIMUM_UNITS, 4);
  assert.equal(resolveProductMinimum({ channel: "retail", wholesaleMinimum: 20, tiers: [] }), 1);
  assert.equal(resolveProductMinimum({ channel: "wholesale", wholesaleMinimum: 6, tiers: [] }), 1);
  assert.equal(wholesaleCartUnitsRemaining(0), 4);
  assert.equal(wholesaleCartUnitsRemaining(3), 1);
  assert.equal(wholesaleCartUnitsRemaining(4), 0);
  assert.equal(wholesaleCartUnitsRemaining(9), 0);
});

test("wholesale products with volume tiers preserve their own configured minimum", () => {
  assert.equal(
    resolveProductMinimum({
      channel: "wholesale",
      wholesaleMinimum: 12,
      tiers: [{ minQty: 12, unitPrice: 3200 }],
    }),
    12
  );
});

const beadTiers = [
  { minQty: 50, unitPrice: 780 },
  { minQty: 200, unitPrice: 700 },
  { minQty: 1000, unitPrice: 600 },
];

test("retail always returns base retail price regardless of tiers", () => {
  assert.equal(
    resolveUnitPrice({
      channel: "retail",
      basePrice: 1200,
      quantity: 1000,
      tiers: beadTiers,
    }),
    1200
  );
});

test("wholesale selects highest tier whose minQty <= quantity", () => {
  assert.equal(
    resolveUnitPrice({ channel: "wholesale", basePrice: 850, quantity: 50, tiers: beadTiers }),
    780
  );
  assert.equal(
    resolveUnitPrice({ channel: "wholesale", basePrice: 850, quantity: 199, tiers: beadTiers }),
    780
  );
  assert.equal(
    resolveUnitPrice({ channel: "wholesale", basePrice: 850, quantity: 200, tiers: beadTiers }),
    700
  );
  assert.equal(
    resolveUnitPrice({ channel: "wholesale", basePrice: 850, quantity: 300, tiers: beadTiers }),
    700
  );
  assert.equal(
    resolveUnitPrice({ channel: "wholesale", basePrice: 850, quantity: 1000, tiers: beadTiers }),
    600
  );
});

test("wholesale falls back to base wholesale price when no tier matches", () => {
  assert.equal(
    resolveUnitPrice({ channel: "wholesale", basePrice: 850, quantity: 10, tiers: beadTiers }),
    850
  );
  assert.equal(
    resolveUnitPrice({ channel: "wholesale", basePrice: 59000, quantity: 5, tiers: [] }),
    59000
  );
});

test("retail shipping applies below 250000 and is free from 250000 or for wholesale", () => {
  assert.equal(calculateRetailShipping("retail", 0), 0);
  assert.equal(calculateRetailShipping("retail", 89000), 12000);
  assert.equal(calculateRetailShipping("retail", 250000), 0);
  assert.equal(calculateRetailShipping("wholesale", 89000), 0);
});

test("clampQuantity constrains values to [minQty, maxQty]", () => {
  assert.equal(clampQuantity(10, 50, 500), 50);
  assert.equal(clampQuantity(250, 50, 500), 250);
  assert.equal(clampQuantity(900, 50, 500), 500);
  assert.equal(clampQuantity(0, 1, 2), 1);
  assert.equal(clampQuantity(5, 1, 2), 2);
  assert.equal(clampQuantity(10, 50, 20), 50);
  assert.equal(clampQuantity(Number.NaN, 50, 500), 50);
});

test("isQuantityInRange rejects below minimum, above stock, non-integers, and out-of-stock", () => {
  assert.equal(isQuantityInRange(50, 50, 500), true);
  assert.equal(isQuantityInRange(500, 50, 500), true);
  assert.equal(isQuantityInRange(49, 50, 500), false);
  assert.equal(isQuantityInRange(501, 50, 500), false);
  assert.equal(isQuantityInRange(50, 50, 20), false);
  assert.equal(isQuantityInRange(1.5, 1, 10), false);
  assert.equal(isQuantityInRange(0, 1, 10), false);
});
