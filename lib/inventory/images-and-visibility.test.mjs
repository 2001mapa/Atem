import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOrgProductImagePath,
  detectImageMagicBytes,
  extractOrgProductImagePathFromUrl,
  isSafeOrgProductImagePath,
  MAX_PRODUCT_IMAGE_BYTES,
  PRODUCT_IMAGES_BUCKET,
  validateUploadedImage,
} from "./images.ts";
import {
  computeAvailableStock,
  getAdminProductStatusInfo,
  isProductVisibleInCatalog,
} from "./visibility.ts";
import { canManageInventory, sanitizePortalProduct } from "./import-validator.ts";
import {
  compressImageForUpload,
  computeImageResizeDimensions,
  MAX_DIMENSION,
  shouldUseCompressedWebp,
  WEBP_QUALITY,
} from "./client-image-compress.ts";
import { clampQuantity, isQuantityInRange } from "../portal/pricing.ts";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const FILE_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makeJpegBytes() {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
}

function makePngBytes() {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

function makeWebpBytes() {
  // RIFF....WEBP
  return new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
}

test("accepts valid JPEG, PNG and WebP by real magic bytes", () => {
  const jpg = validateUploadedImage({ bytes: makeJpegBytes(), declaredMime: "image/jpeg" });
  assert.deepEqual(jpg, { ok: true, mimeType: "image/jpeg", ext: "jpg" });

  const png = validateUploadedImage({ bytes: makePngBytes(), declaredMime: "image/png" });
  assert.deepEqual(png, { ok: true, mimeType: "image/png", ext: "png" });

  const webp = validateUploadedImage({ bytes: makeWebpBytes(), declaredMime: "image/webp" });
  assert.deepEqual(webp, { ok: true, mimeType: "image/webp", ext: "webp" });
});

test("rejects SVG, HTML, executables and spoofed MIME types", () => {
  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal(detectImageMagicBytes(svgBytes), null);

  const svgDeclared = validateUploadedImage({ bytes: svgBytes, declaredMime: "image/svg+xml" });
  assert.deepEqual(svgDeclared, { ok: false, code: "UNSUPPORTED_IMAGE_TYPE" });

  // SVG disfrazado como image/png
  const svgSpoofed = validateUploadedImage({ bytes: svgBytes, declaredMime: "image/png" });
  assert.deepEqual(svgSpoofed, { ok: false, code: "INVALID_IMAGE_SIGNATURE" });

  // PNG real pero declarado como image/jpeg (MIME spoofing)
  const mimeMismatch = validateUploadedImage({ bytes: makePngBytes(), declaredMime: "image/jpeg" });
  assert.deepEqual(mimeMismatch, { ok: false, code: "INVALID_IMAGE_SIGNATURE" });

  // HTML disfrazado
  const htmlBytes = new TextEncoder().encode("<!doctype html><html><body>hi</body></html>");
  const htmlSpoofed = validateUploadedImage({ bytes: htmlBytes, declaredMime: "image/webp" });
  assert.deepEqual(htmlSpoofed, { ok: false, code: "INVALID_IMAGE_SIGNATURE" });
});

test("rejects empty files and files exceeding 8 MB", () => {
  const empty = validateUploadedImage({ bytes: new Uint8Array(0), declaredMime: "image/jpeg" });
  assert.deepEqual(empty, { ok: false, code: "EMPTY_FILE" });

  const tooBig = validateUploadedImage({
    bytes: makeJpegBytes(),
    declaredMime: "image/jpeg",
    size: MAX_PRODUCT_IMAGE_BYTES + 1,
  });
  assert.deepEqual(tooBig, { ok: false, code: "FILE_TOO_LARGE" });

  const exactLimit = validateUploadedImage({
    bytes: makeJpegBytes(),
    declaredMime: "image/jpeg",
    size: MAX_PRODUCT_IMAGE_BYTES,
  });
  assert.deepEqual(exactLimit, { ok: true, mimeType: "image/jpeg", ext: "jpg" });
});

test("enforces safe org-scoped storage paths and blocks path traversal and cross-org access", () => {
  const ownPath = buildOrgProductImagePath(ORG_A, FILE_UUID, "webp");
  assert.equal(ownPath, `${ORG_A}/products/${FILE_UUID}.webp`);
  assert.equal(isSafeOrgProductImagePath(ownPath, ORG_A), true);

  // Otra organización no puede operar sobre la ruta de ORG_A
  assert.equal(isSafeOrgProductImagePath(ownPath, ORG_B), false);

  // Path traversal y extensiones prohibidas
  assert.equal(isSafeOrgProductImagePath(`${ORG_A}/products/../${FILE_UUID}.webp`, ORG_A), false);
  assert.equal(isSafeOrgProductImagePath(`../${ORG_A}/products/${FILE_UUID}.webp`, ORG_A), false);
  assert.equal(isSafeOrgProductImagePath(`${ORG_A}\\products\\${FILE_UUID}.webp`, ORG_A), false);
  assert.equal(isSafeOrgProductImagePath(`/${ORG_A}/products/${FILE_UUID}.webp`, ORG_A), false);
  assert.equal(isSafeOrgProductImagePath(`${ORG_A}/products/${FILE_UUID}.svg`, ORG_A), false);
  assert.equal(isSafeOrgProductImagePath(`${ORG_A}/products/mi-foto.jpg`, ORG_A), false);

  // Extracción desde URL pública de Supabase Storage
  const ownUrl = `https://example.supabase.co/storage/v1/object/public/${PRODUCT_IMAGES_BUCKET}/${ownPath}`;
  assert.equal(extractOrgProductImagePathFromUrl(ownUrl, ORG_A), ownPath);
  assert.equal(extractOrgProductImagePathFromUrl(ownUrl, ORG_B), null);
  assert.equal(extractOrgProductImagePathFromUrl("https://cdn.externo.com/foto.jpg", ORG_A), null);
});

test("blocks viewer role from inventory image/product mutations while allowing owner, admin and operator", () => {
  assert.equal(canManageInventory("owner"), true);
  assert.equal(canManageInventory("admin"), true);
  assert.equal(canManageInventory("operator"), true);
  assert.equal(canManageInventory("viewer"), false);
  assert.equal(canManageInventory(""), false);
});

test("catalog visibility hides out-of-stock products without mutating active and hides inactive products even with stock", () => {
  // Publicado con stock disponible
  assert.equal(computeAvailableStock(10, 2), 8);
  assert.equal(isProductVisibleInCatalog({ active: true, onHand: 10, reserved: 2 }), true);
  assert.deepEqual(getAdminProductStatusInfo({ active: true, onHand: 10, reserved: 2 }), {
    primary: "Publicado",
    tone: "published",
    hasReservations: true,
    available: 8,
  });

  // Agotado por reservas (active sigue siendo true, pero available = 0 -> oculto del catálogo)
  assert.equal(isProductVisibleInCatalog({ active: true, onHand: 5, reserved: 5 }), false);
  assert.deepEqual(getAdminProductStatusInfo({ active: true, onHand: 5, reserved: 5 }), {
    primary: "Agotado",
    tone: "out",
    hasReservations: true,
    available: 0,
  });

  // Oculto manualmente aunque tenga stock
  assert.equal(isProductVisibleInCatalog({ active: false, onHand: 15, reserved: 0 }), false);
  assert.deepEqual(getAdminProductStatusInfo({ active: false, onHand: 15, reserved: 0 }), {
    primary: "Oculto manualmente",
    tone: "hidden",
    hasReservations: false,
    available: 15,
  });

  // Stock bajo (1 o 2 disponibles) sigue visible en catálogo
  assert.equal(isProductVisibleInCatalog({ active: true, onHand: 2, reserved: 0 }), true);
  assert.deepEqual(getAdminProductStatusInfo({ active: true, onHand: 2, reserved: 0 }), {
    primary: "Stock bajo",
    tone: "low",
    hasReservations: false,
    available: 2,
  });

  // Al reponer stock, vuelve a aparecer automáticamente sin reactivar nada
  assert.equal(isProductVisibleInCatalog({ active: true, onHand: 8, reserved: 5 }), true);
  assert.equal(getAdminProductStatusInfo({ active: true, onHand: 8, reserved: 5 }).primary, "Publicado");
});

test("cart quantity never exceeds available stock", () => {
  assert.equal(clampQuantity(10, 1, 3), 3);
  assert.equal(isQuantityInRange(3, 1, 3), true);
  assert.equal(isQuantityInRange(4, 1, 3), false);
  assert.equal(isQuantityInRange(1, 1, 0), false);
});

test("portal product payload never exposes cost or internal storage path", () => {
  const sanitized = sanitizePortalProduct(
    {
      id: "prod-1",
      sku: "ARR-001",
      name: "Aretes Brisa",
      description: "Oro laminado 18k",
      category: "Aretes",
      imageUrl: `https://example.supabase.co/storage/v1/object/public/${PRODUCT_IMAGES_BUCKET}/${ORG_A}/products/${FILE_UUID}.webp`,
      cost: 40000,
      retailPrice: 89000,
      wholesalePrice: 68000,
      wholesaleMinimum: 2,
      tiers: [{ minQty: 6, unitPrice: 62000 }],
      available: 5,
    },
    "retail"
  );

  assert.equal("cost" in sanitized, false);
  assert.equal("path" in sanitized, false);
  assert.equal("wholesalePrice" in sanitized, false);
  assert.equal(sanitized.price, 89000);
});

test("client image compression uses MAX_DIMENSION=1800, WEBP_QUALITY=0.86 and preserves aspect ratio", () => {
  assert.equal(MAX_DIMENSION, 1800);
  assert.equal(WEBP_QUALITY, 0.86);

  assert.deepEqual(computeImageResizeDimensions(1800, 1200), {
    scale: 1,
    width: 1800,
    height: 1200,
  });
  assert.deepEqual(computeImageResizeDimensions(3600, 2400), {
    scale: 0.5,
    width: 1800,
    height: 1200,
  });
  assert.deepEqual(computeImageResizeDimensions(1200, 2400), {
    scale: 0.75,
    width: 900,
    height: 1800,
  });
});

test("client image compression keeps original when scale===1 and WebP is not smaller, and uses WebP when resized", () => {
  // Sin redimensionar (scale === 1): si pesa igual o más, siempre devuelve original (JPEG, PNG o WebP)
  assert.equal(
    shouldUseCompressedWebp({ scale: 1, originalSize: 100_000, compressedSize: 100_000 }),
    false
  );
  assert.equal(
    shouldUseCompressedWebp({ scale: 1, originalSize: 100_000, compressedSize: 120_000 }),
    false
  );
  assert.equal(
    shouldUseCompressedWebp({ scale: 1, originalSize: 100_000, compressedSize: 75_000 }),
    true
  );

  // Redimensionada (scale < 1): siempre utiliza el WebP resultante
  assert.equal(
    shouldUseCompressedWebp({ scale: 0.5, originalSize: 100_000, compressedSize: 120_000 }),
    true
  );
  assert.equal(
    shouldUseCompressedWebp({ scale: 0.5, originalSize: 100_000, compressedSize: 60_000 }),
    true
  );
});

test("compressImageForUpload falls back to original file when browser DOM APIs are unavailable", async () => {
  const original = new File([makeJpegBytes()], "aretes.jpg", { type: "image/jpeg" });
  const result = await compressImageForUpload(original);
  assert.equal(result, original);
});
