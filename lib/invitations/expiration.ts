export const ALLOWED_INVITATION_DAYS = [1, 7, 15, 30] as const;
export type AllowedInvitationDays = (typeof ALLOWED_INVITATION_DAYS)[number];

export type InvitationExpirationResult =
  | {
      ok: true;
      neverExpires: true;
      expiresInDays: null;
      expiresAt: null;
      label: "Sin vencimiento";
    }
  | {
      ok: true;
      neverExpires: false;
      expiresInDays: AllowedInvitationDays;
      expiresAt: string;
      label: string;
    }
  | {
      ok: false;
      error: "INVALID_EXPIRATION";
    };

export function parseInvitationExpiration(
  input: {
    expiresInDays?: unknown;
    neverExpires?: unknown;
  },
  nowMs: number = Date.now()
): InvitationExpirationResult {
  const { expiresInDays, neverExpires } = input;

  if (neverExpires !== undefined && typeof neverExpires !== "boolean") {
    return { ok: false, error: "INVALID_EXPIRATION" };
  }

  // Combinación contradictoria: neverExpires: true + expiresInDays explícito no nulo.
  if (neverExpires === true) {
    if (expiresInDays !== undefined && expiresInDays !== null) {
      return { ok: false, error: "INVALID_EXPIRATION" };
    }
    return {
      ok: true,
      neverExpires: true,
      expiresInDays: null,
      expiresAt: null,
      label: "Sin vencimiento",
    };
  }

  // Si neverExpires es false explícito, debe incluir un expiresInDays válido.
  if (neverExpires === false && (expiresInDays === undefined || expiresInDays === null)) {
    return { ok: false, error: "INVALID_EXPIRATION" };
  }

  // Default compatible hacia atrás cuando ambos se omiten: 7 días.
  const rawDays = expiresInDays === undefined ? 7 : expiresInDays;
  if (
    typeof rawDays !== "number" ||
    !Number.isInteger(rawDays) ||
    !(ALLOWED_INVITATION_DAYS as readonly number[]).includes(rawDays)
  ) {
    return { ok: false, error: "INVALID_EXPIRATION" };
  }

  const validDays = rawDays as AllowedInvitationDays;
  const expiresAt = new Date(nowMs + validDays * 86_400_000).toISOString();
  return {
    ok: true,
    neverExpires: false,
    expiresInDays: validDays,
    expiresAt,
    label: validDays === 1 ? "24 horas" : `${validDays} días`,
  };
}

export function isInvitationExpired(
  expiresAt: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (expiresAt === null || expiresAt === undefined) return false;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return true;
  return parsed <= nowMs;
}

export function isSessionExpired(
  expiresAt: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (expiresAt === null || expiresAt === undefined) return false;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return true;
  return parsed <= nowMs;
}

export function formatInvitationDurationLabel(
  value: "never" | "1" | "7" | "15" | "30" | string
): string {
  if (value === "never") return "Sin vencimiento";
  if (value === "1") return "24 horas";
  return `${value} días`;
}

export function formatSessionAccessLabel(expiresAt: string | null): string {
  if (expiresAt === null) {
    return "Acceso sin vencimiento";
  }
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) {
    return "Sesión privada activa";
  }
  const formatted = new Intl.DateTimeFormat("es-CO", {
    dateStyle: "medium",
  }).format(new Date(parsed));
  return `Vigente hasta ${formatted}`;
}

export function buildInvitationWhatsAppUrl(params: {
  recipientName: string;
  recipientPhone?: string | null;
  channel: "retail" | "wholesale";
  url: string;
}): string {
  const channelLabel = params.channel === "wholesale" ? "Mayorista" : "Detal";
  const text = `Hola ${params.recipientName}, aquí tienes tu enlace privado para entrar al catálogo ATEM (${channelLabel}):\n${params.url}`;
  const digits = String(params.recipientPhone ?? "").replace(/\D+/g, "");
  const encoded = encodeURIComponent(text);
  if (digits.length >= 10) {
    const phone = digits.length === 10 ? `57${digits}` : digits;
    return `https://wa.me/${phone}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

const MAX_TEMPORAL_DURATION_MS = 30 * 86_400_000 + 5 * 60_000;

export function deriveSessionExpiresAt(params: {
  invitationCreatedAt: string;
  invitationExpiresAt: string | null;
  redeemedAt: string;
}): { ok: true; expiresAt: string | null } | { ok: false; error: "INVALID_INVITATION_DURATION" } {
  if (params.invitationExpiresAt === null) {
    return { ok: true, expiresAt: null };
  }

  const createdMs = Date.parse(params.invitationCreatedAt);
  const expiresMs = Date.parse(params.invitationExpiresAt);
  const redeemedMs = Date.parse(params.redeemedAt);

  if (!Number.isFinite(createdMs) || !Number.isFinite(expiresMs) || !Number.isFinite(redeemedMs)) {
    return { ok: false, error: "INVALID_INVITATION_DURATION" };
  }

  const durationMs = expiresMs - createdMs;
  if (durationMs <= 0 || durationMs > MAX_TEMPORAL_DURATION_MS) {
    return { ok: false, error: "INVALID_INVITATION_DURATION" };
  }

  return {
    ok: true,
    expiresAt: new Date(redeemedMs + durationMs).toISOString(),
  };
}

// 10 años en segundos (3.650 días) para mantener la cookie persistente en accesos
// indefinidos; la autorización real depende siempre de customer_portal_sessions.revoked_at
// y customers.active en el servidor.
export const INDEFINITE_PORTAL_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 3650;

export function computePortalCookieMaxAge(
  expiresAt: string | null | undefined,
  nowMs: number = Date.now()
): number {
  if (expiresAt === null || expiresAt === undefined) {
    return INDEFINITE_PORTAL_COOKIE_MAX_AGE_SECONDS;
  }
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) {
    return 60 * 60 * 24 * 30;
  }
  return Math.max(60, Math.ceil((parsed - nowMs) / 1000));
}
