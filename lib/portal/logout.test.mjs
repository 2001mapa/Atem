import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { executePortalLogout } from "./logout.ts";

const VALID_TOKEN = "valid-portal-session-token-1234567890123456";
const VALID_HASH = "hash_abc123";

test("1. Revocación exitosa: confirma revoked_at, limpia cookie y devuelve 200 { ok: true }", async () => {
  let receivedHash = "";
  let receivedTimestamp = "";

  const outcome = await executePortalLogout({
    rawToken: VALID_TOKEN,
    isValidToken: () => true,
    hashToken: () => VALID_HASH,
    nowIso: "2026-12-03T12:00:00.000Z",
    revokeByHash: async (tokenHash, revokedAtIso) => {
      receivedHash = tokenHash;
      receivedTimestamp = revokedAtIso;
      return {
        data: { id: "sess-1", revoked_at: revokedAtIso },
        error: null,
      };
    },
  });

  assert.equal(receivedHash, VALID_HASH);
  assert.equal(receivedTimestamp, "2026-12-03T12:00:00.000Z");
  assert.equal(outcome.ok, true);
  assert.equal(outcome.status, 200);
  assert.equal(outcome.clearCookie, true);
  assert.deepEqual(outcome.body, { ok: true });
});

test("2. Sesión ya revocada, vencida o inexistente: devuelve éxito y limpia cookie", async () => {
  const outcomeAlreadyRevoked = await executePortalLogout({
    rawToken: VALID_TOKEN,
    isValidToken: () => true,
    hashToken: () => VALID_HASH,
    revokeByHash: async () => ({
      data: null,
      error: null,
    }),
  });

  assert.equal(outcomeAlreadyRevoked.ok, true);
  assert.equal(outcomeAlreadyRevoked.status, 200);
  assert.equal(outcomeAlreadyRevoked.clearCookie, true);
  assert.deepEqual(outcomeAlreadyRevoked.body, { ok: true });

  const outcomeMissingCookie = await executePortalLogout({
    rawToken: undefined,
    isValidToken: () => false,
    hashToken: () => {
      throw new Error("should not hash missing token");
    },
    revokeByHash: async () => {
      throw new Error("should not query DB without valid token");
    },
  });

  assert.equal(outcomeMissingCookie.ok, true);
  assert.equal(outcomeMissingCookie.status, 200);
  assert.equal(outcomeMissingCookie.clearCookie, true);
  assert.deepEqual(outcomeMissingCookie.body, { ok: true });
});

test("3. Fallo devuelto por Supabase ({ error }): devuelve 500 PORTAL_LOGOUT_FAILED con diagnosticId y conserva cookie", async () => {
  const outcome = await executePortalLogout({
    rawToken: VALID_TOKEN,
    isValidToken: () => true,
    hashToken: () => VALID_HASH,
    diagnosticIdFactory: () => "deadbeef",
    revokeByHash: async () => ({
      data: null,
      error: {
        code: "57014",
        message: "statement timeout while updating customer_portal_sessions",
      },
    }),
  });

  assert.equal(outcome.ok, false);
  assert.equal(outcome.status, 500);
  assert.equal(outcome.clearCookie, false);
  assert.deepEqual(outcome.body, {
    ok: false,
    code: "PORTAL_LOGOUT_FAILED",
    diagnosticId: "plogout_deadbeef",
  });
  assert.equal(outcome.logContext.diagnosticId, "plogout_deadbeef");
  assert.equal(outcome.logContext.errorCode, "57014");
  assert.ok(outcome.logContext.errorMessage.includes("statement timeout"));
});

test("4. Si la fila actualizada no establece revoked_at o Supabase lanza excepción: conserva cookie y devuelve 500", async () => {
  const outcomeNullRevoked = await executePortalLogout({
    rawToken: VALID_TOKEN,
    isValidToken: () => true,
    hashToken: () => VALID_HASH,
    diagnosticIdFactory: () => "11223344",
    revokeByHash: async () => ({
      data: { id: "sess-1", revoked_at: null },
      error: null,
    }),
  });

  assert.equal(outcomeNullRevoked.ok, false);
  assert.equal(outcomeNullRevoked.status, 500);
  assert.equal(outcomeNullRevoked.clearCookie, false);
  assert.equal(outcomeNullRevoked.body.code, "PORTAL_LOGOUT_FAILED");
  assert.equal(outcomeNullRevoked.body.diagnosticId, "plogout_11223344");

  const outcomeThrown = await executePortalLogout({
    rawToken: VALID_TOKEN,
    isValidToken: () => true,
    hashToken: () => VALID_HASH,
    diagnosticIdFactory: () => "55667788",
    revokeByHash: async () => {
      throw new Error("network failure");
    },
  });

  assert.equal(outcomeThrown.ok, false);
  assert.equal(outcomeThrown.status, 500);
  assert.equal(outcomeThrown.clearCookie, false);
  assert.equal(outcomeThrown.body.code, "PORTAL_LOGOUT_FAILED");
});

test("5. Route y PortalShellHeader: cookie solo se elimina en éxito y UI redirige solo si response.ok", () => {
  const routeSource = fs.readFileSync(
    path.join(process.cwd(), "app", "api", "portal", "logout", "route.ts"),
    "utf8"
  );

  // En fallo (!outcome.ok) retorna inmediatamente sin tocar cookies
  const errorBranchIdx = routeSource.indexOf("if (!outcome.ok)");
  const clearCookieIdx = routeSource.indexOf("if (outcome.clearCookie)");
  assert.ok(errorBranchIdx > 0, "Route must explicitly branch on !outcome.ok");
  assert.ok(clearCookieIdx > errorBranchIdx, "Cookie clearing must only happen after success branch");
  assert.ok(routeSource.includes(".select(\"id, revoked_at\")"), "Route must confirm revoked_at via select");
  assert.ok(routeSource.includes("maxAge: 0"), "Route must expire PORTAL_COOKIE on success");

  const headerSource = fs.readFileSync(
    path.join(process.cwd(), "app", "catalogo", "PortalShellHeader.tsx"),
    "utf8"
  );
  assert.ok(headerSource.includes("if (!response.ok)"), "PortalShellHeader must check response.ok");
  assert.ok(
    headerSource.includes("No pudimos cerrar la sesión. Intenta nuevamente."),
    "PortalShellHeader must display exact short error message on failure"
  );
  assert.ok(headerSource.includes("if (loggingOut) return;"), "PortalShellHeader must guard double click");
});
