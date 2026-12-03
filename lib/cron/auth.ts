import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Extrae el token del encabezado Authorization: Bearer <token> o x-cron-secret.
 */
export function extractCronToken(headers: {
  authorization?: string | null;
  cronSecretHeader?: string | null;
}): string | null {
  const auth = headers.authorization?.trim() ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    return token.length > 0 ? token : null;
  }
  const direct = headers.cronSecretHeader?.trim() ?? "";
  return direct.length > 0 ? direct : null;
}

/**
 * Comparación en tiempo constante usando digest SHA-256 + timingSafeEqual.
 * Devuelve false si el secreto esperado está vacío o no coincide.
 */
export function verifyCronSecret(
  providedToken: string | null | undefined,
  expectedSecret: string | null | undefined
): boolean {
  if (typeof expectedSecret !== "string" || expectedSecret.trim().length === 0) {
    return false;
  }
  if (typeof providedToken !== "string" || providedToken.trim().length === 0) {
    return false;
  }

  const a = createHash("sha256").update(providedToken.trim(), "utf8").digest();
  const b = createHash("sha256").update(expectedSecret.trim(), "utf8").digest();
  return timingSafeEqual(a, b);
}
