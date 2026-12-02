// Debe mantenerse sincronizado con isValidTokenFormat() en lib/invitations/tokens.ts.
const TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;
const INVITATION_PATH_REGEX = /^\/invitacion\/([A-Za-z0-9_-]{32,128})\/?$/;
const PHONE_ONLY_REGEX = /^\+?\d[\d\s-]{6,18}$/;

const INVALID_FORMAT_MESSAGE =
  "El código de invitación no tiene un formato válido. Revisa el enlace enviado por ATEM.";

export type ExtractInvitationResult = {
  token: string | null;
  error: string | null;
};

export function extractInvitationToken(raw: string): ExtractInvitationResult {
  const value = raw.trim();
  if (!value) {
    return { token: null, error: "Pega tu enlace o código de invitación para continuar." };
  }
  if (value.includes("\\")) {
    return { token: null, error: INVALID_FORMAT_MESSAGE };
  }
  if (PHONE_ONLY_REGEX.test(value)) {
    return {
      token: null,
      error:
        "No puedes ingresar solo con tu número de WhatsApp. Pega el enlace o código de invitación enviado por ATEM.",
    };
  }

  if (/^https?:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      const match = parsed.pathname.match(INVITATION_PATH_REGEX);
      if (!match) {
        return { token: null, error: INVALID_FORMAT_MESSAGE };
      }
      return { token: match[1], error: null };
    } catch {
      return { token: null, error: INVALID_FORMAT_MESSAGE };
    }
  }

  if (value.startsWith("/")) {
    const match = value.match(INVITATION_PATH_REGEX);
    if (!match) {
      return { token: null, error: INVALID_FORMAT_MESSAGE };
    }
    return { token: match[1], error: null };
  }

  if (!TOKEN_REGEX.test(value)) {
    return { token: null, error: INVALID_FORMAT_MESSAGE };
  }

  return { token: value, error: null };
}
