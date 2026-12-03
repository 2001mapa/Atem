export type PortalLogoutDbResult = {
  data: { id?: string; revoked_at?: string | null } | null;
  error: { code?: string | null; message?: string | null } | null;
};

export type PortalLogoutOutcome =
  | {
      ok: true;
      status: 200;
      clearCookie: true;
      body: { ok: true };
    }
  | {
      ok: false;
      status: 500;
      clearCookie: false;
      body: { ok: false; code: "PORTAL_LOGOUT_FAILED"; diagnosticId: string };
      logContext: { diagnosticId: string; errorCode: string | null; errorMessage: string };
    };

function sanitizeErrorMessage(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "Unknown database error")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[JWT_REDACTED]")
    .trim();
  return cleaned.slice(0, 180) || "Unknown database error";
}

function makeDiagnosticId(idFactory?: () => string): string {
  const raw = idFactory ? idFactory() : crypto.randomUUID().slice(0, 8);
  return `plogout_${raw}`;
}

export async function executePortalLogout(params: {
  rawToken: string | undefined;
  isValidToken: (token: string) => boolean;
  hashToken: (token: string) => string;
  revokeByHash: (tokenHash: string, revokedAtIso: string) => Promise<PortalLogoutDbResult>;
  nowIso?: string;
  diagnosticIdFactory?: () => string;
}): Promise<PortalLogoutOutcome> {
  const { rawToken, isValidToken, hashToken, revokeByHash, nowIso, diagnosticIdFactory } = params;

  // Sin cookie o formato inválido: no hay sesión válida activa, limpiar cookie de forma segura.
  if (!rawToken || !isValidToken(rawToken)) {
    return {
      ok: true,
      status: 200,
      clearCookie: true,
      body: { ok: true },
    };
  }

  let tokenHash: string;
  try {
    tokenHash = hashToken(rawToken);
  } catch (err) {
    const diagnosticId = makeDiagnosticId(diagnosticIdFactory);
    return {
      ok: false,
      status: 500,
      clearCookie: false,
      body: { ok: false, code: "PORTAL_LOGOUT_FAILED", diagnosticId },
      logContext: {
        diagnosticId,
        errorCode: "TOKEN_HASH_FAILED",
        errorMessage: sanitizeErrorMessage(err instanceof Error ? err.message : null),
      },
    };
  }

  let dbResult: PortalLogoutDbResult;
  try {
    dbResult = await revokeByHash(tokenHash, nowIso ?? new Date().toISOString());
  } catch (err) {
    const diagnosticId = makeDiagnosticId(diagnosticIdFactory);
    return {
      ok: false,
      status: 500,
      clearCookie: false,
      body: { ok: false, code: "PORTAL_LOGOUT_FAILED", diagnosticId },
      logContext: {
        diagnosticId,
        errorCode: "SUPABASE_UNAVAILABLE",
        errorMessage: sanitizeErrorMessage(err instanceof Error ? err.message : null),
      },
    };
  }

  if (dbResult.error) {
    const diagnosticId = makeDiagnosticId(diagnosticIdFactory);
    return {
      ok: false,
      status: 500,
      clearCookie: false,
      body: { ok: false, code: "PORTAL_LOGOUT_FAILED", diagnosticId },
      logContext: {
        diagnosticId,
        errorCode: dbResult.error.code ? String(dbResult.error.code).slice(0, 64) : null,
        errorMessage: sanitizeErrorMessage(dbResult.error.message),
      },
    };
  }

  // Si actualizó una fila, confirmar explícitamente que revoked_at quedó establecido.
  if (dbResult.data && !dbResult.data.revoked_at) {
    const diagnosticId = makeDiagnosticId(diagnosticIdFactory);
    return {
      ok: false,
      status: 500,
      clearCookie: false,
      body: { ok: false, code: "PORTAL_LOGOUT_FAILED", diagnosticId },
      logContext: {
        diagnosticId,
        errorCode: "REVOKED_AT_NOT_SET",
        errorMessage: "Session update returned without revoked_at timestamp",
      },
    };
  }

  // Revocación exitosa (data.revoked_at presente) o sesión ya revocada/vencida/inexistente (data === null).
  return {
    ok: true,
    status: 200,
    clearCookie: true,
    body: { ok: true },
  };
}
