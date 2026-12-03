export const PRODUCT_IMAGES_BUCKET = "product-images";
export const MAX_PRODUCT_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB

export type AllowedImageMime = "image/jpeg" | "image/png" | "image/webp";
export type AllowedImageExt = "jpg" | "png" | "webp";

const MIME_TO_EXT: Record<AllowedImageMime, AllowedImageExt> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const ALLOWED_MIMES = new Set<string>(["image/jpeg", "image/png", "image/webp"]);
const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * Valida la firma binaria (magic bytes) real del archivo.
 * Acepta únicamente JPEG, PNG y WebP; rechaza SVG, HTML, ejecutables y formatos desconocidos.
 */
export function detectImageMagicBytes(bytes: Uint8Array): AllowedImageMime | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export type ImageValidationResult =
  | { ok: true; mimeType: AllowedImageMime; ext: AllowedImageExt }
  | {
      ok: false;
      code:
        | "EMPTY_FILE"
        | "FILE_TOO_LARGE"
        | "UNSUPPORTED_IMAGE_TYPE"
        | "INVALID_IMAGE_SIGNATURE";
    };

export function validateUploadedImage(input: {
  bytes: Uint8Array;
  declaredMime?: string | null;
  size?: number;
}): ImageValidationResult {
  const actualSize = input.size ?? input.bytes.length;
  if (actualSize <= 0 || input.bytes.length === 0) {
    return { ok: false, code: "EMPTY_FILE" };
  }
  if (actualSize > MAX_PRODUCT_IMAGE_BYTES || input.bytes.length > MAX_PRODUCT_IMAGE_BYTES) {
    return { ok: false, code: "FILE_TOO_LARGE" };
  }

  const normalizedDeclared = input.declaredMime?.trim().toLowerCase() || "";
  if (normalizedDeclared && !ALLOWED_MIMES.has(normalizedDeclared)) {
    return { ok: false, code: "UNSUPPORTED_IMAGE_TYPE" };
  }

  const detected = detectImageMagicBytes(input.bytes);
  if (!detected) {
    return { ok: false, code: "INVALID_IMAGE_SIGNATURE" };
  }

  // Si el navegador declaró un MIME distinto a la firma binaria real (MIME spoofing), se rechaza.
  if (normalizedDeclared && normalizedDeclared !== detected) {
    return { ok: false, code: "INVALID_IMAGE_SIGNATURE" };
  }

  return { ok: true, mimeType: detected, ext: MIME_TO_EXT[detected] };
}

export function buildOrgProductImagePath(
  organizationId: string,
  fileUuid: string,
  ext: AllowedImageExt
): string {
  return `${organizationId}/products/${fileUuid}.${ext}`;
}

/**
 * Valida estrictamente que la ruta pertenezca a la organización y no contenga
 * path traversal (.., \, //, prefijos ajenos o extensiones no permitidas).
 */
export function isSafeOrgProductImagePath(path: unknown, organizationId: string): path is string {
  if (typeof path !== "string" || !organizationId) return false;
  if (path.includes("..") || path.includes("\\") || path.startsWith("/") || path.includes("\0")) {
    return false;
  }
  const escapedOrg = organizationId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escapedOrg}/products/${UUID_PART}\\.(jpg|png|webp)$`, "i");
  return pattern.test(path);
}

/**
 * Extrae la ruta interna del bucket product-images a partir de una URL pública
 * únicamente si pertenece a la organización autorizada.
 */
export function extractOrgProductImagePathFromUrl(
  imageUrl: string | null | undefined,
  organizationId: string
): string | null {
  if (!imageUrl || !organizationId) return null;
  const marker = `/storage/v1/object/public/${PRODUCT_IMAGES_BUCKET}/`;
  const idx = imageUrl.indexOf(marker);
  if (idx === -1) return null;
  const rawPath = imageUrl.slice(idx + marker.length).split("?")[0].split("#")[0];
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  return isSafeOrgProductImagePath(decoded, organizationId) ? decoded : null;
}
