/**
 * Valida si el encabezado Content-Type corresponde a JSON válido
 * (ej. "application/json", "application/json; charset=utf-8", variaciones de mayúsculas).
 */
export function isJsonContentType(contentType: string | null | undefined): boolean {
  if (!contentType) return false;
  const trimmed = contentType.trim();
  if (!trimmed) return false;

  const [mediaType, ...params] = trimmed.split(";");
  if (mediaType.trim().toLowerCase() !== "application/json") {
    return false;
  }

  for (const rawParam of params) {
    const param = rawParam.trim();
    if (!param) continue;
    const eqIndex = param.indexOf("=");
    if (eqIndex <= 0 || eqIndex === param.length - 1) {
      return false;
    }
  }

  return true;
}

/**
 * Valida Content-Type para endpoints que aceptan body JSON obligatorio u opcional.
 * - Si allowEmptyBody es true y hasBody es false, permite solicitudes sin Content-Type.
 * - Si hasBody es true (o allowEmptyBody es false), exige application/json.
 */
export function isAllowedJsonRequest(
  contentType: string | null | undefined,
  options: { allowEmptyBody?: boolean; hasBody?: boolean } = {}
): boolean {
  const { allowEmptyBody = false, hasBody = true } = options;
  if (allowEmptyBody && !hasBody) {
    return true;
  }
  return isJsonContentType(contentType);
}
