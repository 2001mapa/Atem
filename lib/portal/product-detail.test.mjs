import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  closeProductDetailState,
  getScarcityLabel,
  handleProductDetailEscape,
  INITIAL_PRODUCT_DETAIL_STATE,
  openProductDetailState,
  openProductLightboxState,
  resolveActiveTierMinQty,
} from "./product-detail.ts";
import {
  calculateRetailShipping,
  clampQuantity,
  isQuantityInRange,
  resolveUnitPrice,
} from "./pricing.ts";
import { sanitizePortalProduct } from "../inventory/import-validator.ts";

const SAMPLE_BEADS = {
  id: "prod-balin-1",
  sku: "BAL-0400",
  name: "Balín Liso 4mm Oro Laminado 18k",
  description: "Balín liso de 4mm en oro laminado 18k. Venta mayorista por volumen.",
  category: "Balines",
  imageUrl: null,
  cost: 900,
  retailPrice: 2800,
  wholesalePrice: 1800,
  wholesaleMinimum: 50,
  tiers: [
    { minQty: 200, unitPrice: 1600 },
    { minQty: 300, unitPrice: 1500 },
    { minQty: 1000, unitPrice: 1350 },
  ],
  available: 650,
};

test("opens and closes product detail and prioritizes closing lightbox on Escape", () => {
  assert.deepEqual(INITIAL_PRODUCT_DETAIL_STATE, {
    productId: null,
    lightboxOpen: false,
  });

  const opened = openProductDetailState("prod-1");
  assert.deepEqual(opened, { productId: "prod-1", lightboxOpen: false });

  const withLightbox = openProductLightboxState(opened);
  assert.deepEqual(withLightbox, { productId: "prod-1", lightboxOpen: true });

  // Primer Escape cierra solo el lightbox y mantiene el detalle abierto
  const afterFirstEscape = handleProductDetailEscape(withLightbox);
  assert.deepEqual(afterFirstEscape, { productId: "prod-1", lightboxOpen: false });

  // Segundo Escape cierra el detalle
  const afterSecondEscape = handleProductDetailEscape(afterFirstEscape);
  assert.deepEqual(afterSecondEscape, { productId: null, lightboxOpen: false });

  // Cierre directo desde botón o overlay
  assert.deepEqual(closeProductDetailState(), { productId: null, lightboxOpen: false });
});

test("scarcity labels match Última unidad and Últimas 2 unidades", () => {
  assert.equal(getScarcityLabel(1), "Última unidad");
  assert.equal(getScarcityLabel(2), "Últimas 2 unidades");
  assert.equal(getScarcityLabel(3), null);
  assert.equal(getScarcityLabel(0), null);
});

test("channel separation hides cost, hides wholesale data from retail, and hides retail price from wholesale", () => {
  const retailProduct = sanitizePortalProduct(SAMPLE_BEADS, "retail");
  assert.equal(retailProduct.price, 2800);
  assert.equal("cost" in retailProduct, false);
  assert.equal("wholesalePrice" in retailProduct, false);
  assert.equal(retailProduct.wholesaleMinimum, null);
  assert.deepEqual(retailProduct.tiers, []);

  const wholesaleProduct = sanitizePortalProduct(SAMPLE_BEADS, "wholesale");
  assert.equal(wholesaleProduct.price, 1800);
  assert.equal(wholesaleProduct.wholesaleMinimum, 50);
  assert.equal(wholesaleProduct.tiers.length, 3);
  assert.equal("cost" in wholesaleProduct, false);
  assert.equal("retailPrice" in wholesaleProduct, false);
});

test("preserves null imageUrl for neutral placeholder without injecting fallback photo", () => {
  const retailProduct = sanitizePortalProduct(SAMPLE_BEADS, "retail");
  assert.equal(retailProduct.imageUrl, null);
});

test("shared quantity state between card and detail updates active tier, dynamic unit price, and respects stock ceiling", () => {
  const draftQty = { [SAMPLE_BEADS.id]: 50 };
  const minQty = SAMPLE_BEADS.wholesaleMinimum;
  const maxForOrder = SAMPLE_BEADS.available;

  // Cambio desde el detalle (ej. selección rápida 300) actualiza el mismo estado compartido con la tarjeta
  draftQty[SAMPLE_BEADS.id] = clampQuantity(300, minQty, maxForOrder);
  assert.equal(draftQty[SAMPLE_BEADS.id], 300);

  assert.equal(
    resolveActiveTierMinQty({
      channel: "wholesale",
      quantity: draftQty[SAMPLE_BEADS.id],
      tiers: SAMPLE_BEADS.tiers,
    }),
    300
  );
  assert.equal(
    resolveUnitPrice({
      channel: "wholesale",
      basePrice: SAMPLE_BEADS.wholesalePrice,
      quantity: draftQty[SAMPLE_BEADS.id],
      tiers: SAMPLE_BEADS.tiers,
    }),
    1500
  );

  // No permite superar stock disponible (650 < 1000)
  assert.equal(clampQuantity(1000, minQty, maxForOrder), 650);
  assert.equal(isQuantityInRange(1000, minQty, maxForOrder), false);
  assert.equal(isQuantityInRange(650, minQty, maxForOrder), true);

  // Detal nunca activa escalas mayoristas y conserva su lógica de envío
  assert.equal(
    resolveActiveTierMinQty({
      channel: "retail",
      quantity: 300,
      tiers: SAMPLE_BEADS.tiers,
    }),
    null
  );
  assert.equal(calculateRetailShipping("retail", 120_000), 12_000);
  assert.equal(calculateRetailShipping("retail", 250_000), 0);
  assert.equal(calculateRetailShipping("wholesale", 120_000), 0);
});

test("catalog card opens detail only from photo and title, removes Ver detalle bar, and keeps single-row CSS cascade clean", () => {
  const clientSource = readFileSync("app/catalogo/PortalCatalogClient.tsx", "utf8");
  const cssSource = readFileSync("app/portal.css", "utf8");

  // No existe botón/enlace "Ver detalle" en el cuerpo de la tarjeta
  assert.equal(clientSource.includes("portal-card-detail-link"), false);
  assert.equal(clientSource.includes(">Ver detalle<"), false);

  // Fotografía, título y el enlace móvil "Ver escalas" (solo productos con escalas) llaman a openProductDetail
  assert.equal(clientSource.includes("portal-card-media-trigger"), true);
  assert.equal(clientSource.includes("portal-card-title-trigger"), true);
  assert.equal(clientSource.includes("Ver producto"), true);
  assert.equal(clientSource.includes("Ver escalas"), true);
  const openCalls = clientSource.match(/openProductDetail\(/g) ?? [];
  assert.equal(openCalls.length, 3);

  // Botones rápidos (portal-quick-qty) solo existen dentro del modal Ver producto, nunca en la tarjeta del catálogo
  const quickQtyMatches = clientSource.match(/className="portal-quick-qty"/g) ?? [];
  assert.equal(quickQtyMatches.length, 1);

  // Cascada CSS sin reglas heredadas que anulen .portal-card-controls o conviertan botones en franja negra
  assert.equal(cssSource.includes(".customer-product-copy>div{"), false);
  assert.equal(cssSource.includes(".customer-product-copy>button{"), false);
  assert.equal(cssSource.includes(".portal-card-controls{margin-top:auto;padding-top:12px;display:grid;grid-template-columns:126px minmax(0,1fr);gap:8px;align-items:center}"), true);
});
