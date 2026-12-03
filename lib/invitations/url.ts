function parseHttpOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export type InvitationUrlOptions = {
  configuredSiteUrl?: string;
  vercelProductionHost?: string;
  requestOrigin?: string;
  nodeEnv?: string;
};

/**
 * Construye una URL de invitación segura priorizando la configuración explícita
 * del servidor:
 * 1. NEXT_PUBLIC_SITE_URL
 * 2. VERCEL_PROJECT_PRODUCTION_URL
 * 3. requestOrigin (únicamente en desarrollo)
 * 4. http://localhost:3000 (únicamente en desarrollo)
 *
 * En producción, si no existe un origen seguro configurado, lanza SITE_URL_NOT_CONFIGURED.
 */
export function buildInvitationUrl(token: string, options: InvitationUrlOptions = {}): string {
  const configuredOrigin = parseHttpOrigin(options.configuredSiteUrl);
  const vercelHost = options.vercelProductionHost?.trim();
  const vercelOrigin = vercelHost
    ? parseHttpOrigin(vercelHost.startsWith("http") ? vercelHost : `https://${vercelHost}`)
    : null;
  const requestOrigin = parseHttpOrigin(options.requestOrigin);
  const isProd = (options.nodeEnv ?? "development") === "production";

  let baseOrigin = configuredOrigin ?? vercelOrigin;

  if (!baseOrigin) {
    if (isProd) {
      throw new Error("SITE_URL_NOT_CONFIGURED");
    }
    baseOrigin = requestOrigin ?? "http://localhost:3000";
  }

  return new URL(`/invitacion/${encodeURIComponent(token)}`, baseOrigin).toString();
}
