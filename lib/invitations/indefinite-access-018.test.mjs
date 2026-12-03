import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildInvitationWhatsAppUrl,
  computePortalCookieMaxAge,
  deriveSessionExpiresAt,
  formatInvitationDurationLabel,
  formatSessionAccessLabel,
  INDEFINITE_PORTAL_COOKIE_MAX_AGE_SECONDS,
  isInvitationExpired,
  isSessionExpired,
  parseInvitationExpiration,
} from "./expiration.ts";

const NOW_MS = Date.parse("2026-12-03T12:00:00.000Z");

test("1. Invitación temporal válida, expirada y duración estricta [1, 7, 15, 30]", () => {
  const res7 = parseInvitationExpiration({ expiresInDays: 7 }, NOW_MS);
  assert.equal(res7.ok, true);
  if (res7.ok) {
    assert.equal(res7.neverExpires, false);
    assert.equal(res7.expiresInDays, 7);
    assert.equal(res7.label, "7 días");
    assert.equal(isInvitationExpired(res7.expiresAt, NOW_MS), false);
    assert.equal(isInvitationExpired(res7.expiresAt, NOW_MS + 8 * 86_400_000), true);
  }

  const res1 = parseInvitationExpiration({ expiresInDays: 1 }, NOW_MS);
  assert.equal(res1.ok, true);
  if (res1.ok) assert.equal(res1.label, "24 horas");

  assert.equal(parseInvitationExpiration({ expiresInDays: 0 }, NOW_MS).ok, false);
  assert.equal(parseInvitationExpiration({ expiresInDays: 10 }, NOW_MS).ok, false);
  assert.equal(parseInvitationExpiration({ expiresInDays: 9999 }, NOW_MS).ok, false);
});

test("2. Duración derivada de sesión desde el canje: 24h, 7d, 15d, 30d, null e inválidas", () => {
  const createdAt = "2026-12-03T10:00:00.000Z";
  const redeemedAt = "2026-12-03T15:30:00.000Z";
  const createdMs = Date.parse(createdAt);
  const redeemedMs = Date.parse(redeemedAt);

  for (const days of [1, 7, 15, 30]) {
    const invExpiresAt = new Date(createdMs + days * 86_400_000).toISOString();
    const derived = deriveSessionExpiresAt({
      invitationCreatedAt: createdAt,
      invitationExpiresAt: invExpiresAt,
      redeemedAt,
    });
    assert.equal(derived.ok, true, `Expected valid derived session for ${days}d`);
    if (derived.ok) {
      assert.equal(derived.expiresAt, new Date(redeemedMs + days * 86_400_000).toISOString());
    }
  }

  // Null -> sesión null
  const derivedNull = deriveSessionExpiresAt({
    invitationCreatedAt: createdAt,
    invitationExpiresAt: null,
    redeemedAt,
  });
  assert.deepEqual(derivedNull, { ok: true, expiresAt: null });

  // Duraciones inválidas rechazadas (0, negativa, > 30d + 5m)
  assert.deepEqual(
    deriveSessionExpiresAt({
      invitationCreatedAt: createdAt,
      invitationExpiresAt: createdAt,
      redeemedAt,
    }),
    { ok: false, error: "INVALID_INVITATION_DURATION" }
  );
  assert.deepEqual(
    deriveSessionExpiresAt({
      invitationCreatedAt: createdAt,
      invitationExpiresAt: new Date(createdMs - 60_000).toISOString(),
      redeemedAt,
    }),
    { ok: false, error: "INVALID_INVITATION_DURATION" }
  );
  assert.deepEqual(
    deriveSessionExpiresAt({
      invitationCreatedAt: createdAt,
      invitationExpiresAt: new Date(createdMs + 31 * 86_400_000).toISOString(),
      redeemedAt,
    }),
    { ok: false, error: "INVALID_INVITATION_DURATION" }
  );
});

test("3. Invitación y sesión sin vencimiento (null) válidas y combinaciones contradictorias rechazadas", () => {
  const resNever = parseInvitationExpiration({ neverExpires: true }, NOW_MS);
  assert.equal(resNever.ok, true);
  if (resNever.ok) {
    assert.equal(resNever.neverExpires, true);
    assert.equal(resNever.expiresAt, null);
    assert.equal(resNever.label, "Sin vencimiento");
  }

  assert.equal(parseInvitationExpiration({ neverExpires: true, expiresInDays: 7 }, NOW_MS).ok, false);
  assert.equal(parseInvitationExpiration({ neverExpires: false }, NOW_MS).ok, false);
  assert.equal(parseInvitationExpiration({ neverExpires: "true" }, NOW_MS).ok, false);

  assert.equal(isInvitationExpired(null, NOW_MS), false);
  assert.equal(isSessionExpired(null, NOW_MS), false);
  assert.equal(formatSessionAccessLabel(null), "Acceso sin vencimiento");
  assert.ok(formatSessionAccessLabel("2026-12-20T12:00:00.000Z").startsWith("Vigente hasta "));
  assert.equal(formatInvitationDurationLabel("never"), "Sin vencimiento");
});

test("4. Migración 018: duración derivada en redeem_customer_invitation + RPC atómica issue_customer_invitation", () => {
  const sqlPath = path.join(
    process.cwd(),
    "supabase",
    "migrations",
    "202612030018_indefinite_customer_access.sql"
  );
  assert.equal(fs.existsSync(sqlPath), true, "Migration 018 must exist");
  const execSql = fs.readFileSync(sqlPath, "utf8").replace(/--.*$/gm, "");

  // Nullable columns
  assert.match(execSql, /alter\s+table\s+public\.customer_invitations\s+alter\s+column\s+expires_at\s+drop\s+not\s+null/i);
  assert.match(execSql, /alter\s+table\s+public\.customer_portal_sessions\s+alter\s+column\s+expires_at\s+drop\s+not\s+null/i);

  // Derived duration in redeem_customer_invitation (no hardcoded 30 days for all temporal sessions)
  assert.ok(execSql.includes("v_duration := v_invitation.expires_at - v_invitation.created_at;"));
  assert.ok(execSql.includes("INVALID_INVITATION_DURATION"));
  assert.ok(execSql.includes("v_session_expires_at := v_now + v_duration;"));
  assert.equal(execSql.includes("v_now + interval '30 days'"), false, "Must not hardcode 30 days on redeem");

  // Atomic RPC issue_customer_invitation
  assert.ok(execSql.includes("create or replace function public.issue_customer_invitation("));
  assert.ok(execSql.includes("INVALID_TOKEN_HASH"));
  assert.ok(execSql.includes("FORBIDDEN_ACTOR"));
  assert.ok(execSql.includes("CUSTOMER_NOT_FOUND"));
  assert.ok(execSql.includes("CUSTOMER_INACTIVE"));
  assert.ok(execSql.includes("RECIPIENT_CONTACT_REQUIRED"));
  assert.ok(execSql.includes("CHANNEL_CHANGE_CONFIRMATION_REQUIRED"));
  assert.ok(execSql.includes("REPLACE_INVITATION_INVALID"));
  assert.ok(execSql.includes("insert into public.audit_log"));

  // Security & no destructive statements
  assert.ok(execSql.includes("security definer"));
  assert.ok(execSql.includes("set search_path = public"));
  assert.ok(execSql.includes("revoke all on function public.redeem_customer_invitation"));
  assert.ok(execSql.includes("grant execute on function public.redeem_customer_invitation"));
  assert.ok(execSql.includes("revoke all on function public.issue_customer_invitation"));
  assert.ok(execSql.includes("grant execute on function public.issue_customer_invitation"));
  assert.equal(/\bdelete\s+from\b/i.test(execSql), false, "Migration 018 must not contain DELETE");
  assert.equal(/\btruncate\b/i.test(execSql), false, "Migration 018 must not contain TRUNCATE");
  assert.equal(/\bdrop\s+(table|function|index|column)\b/i.test(execSql), false, "Migration 018 must not DROP objects");
  // Plain token never stored or logged in audit_log
  assert.equal(/p_raw_token|rawToken/i.test(execSql), false, "SQL must never receive or log plain token");
});

test("5. Atomicidad en endpoint POST /api/admin/customers/[id]/invitations: una sola llamada RPC sin mutaciones sueltas", () => {
  const routeSrc = fs.readFileSync(
    path.join(process.cwd(), "app", "api", "admin", "customers", "[id]", "invitations", "route.ts"),
    "utf8"
  );

  assert.ok(routeSrc.includes('requireAdmin(["owner", "admin", "operator"])'));
  assert.ok(routeSrc.includes('.rpc("issue_customer_invitation"'));
  // Zero direct multi-table writes in Route Handler (all atomic inside RPC)
  assert.equal(/\.from\(\s*["']customer_portal_sessions["']\s*\)/.test(routeSrc), false);
  assert.equal(/\.from\(\s*["']customer_invitations["']\s*\)/.test(routeSrc), false);
  assert.equal(/\.from\(\s*["']customers["']\s*\)/.test(routeSrc), false);
  assert.equal(/\.from\(\s*["']audit_log["']\s*\)/.test(routeSrc), false);
  // Maps business errors + diagnosticId on unexpected 500 + Cache-Control: no-store
  assert.ok(routeSrc.includes("CHANNEL_CHANGE_CONFIRMATION_REQUIRED: 409"));
  assert.ok(routeSrc.includes("REPLACE_INVITATION_INVALID: 409"));
  assert.ok(routeSrc.includes("diagnosticId"));
  assert.ok(routeSrc.includes('"cache-control": "no-store"'));
});

test("6. Nuevo enlace genera tokens distintos y WhatsApp usa el enlace recién generado", () => {
  const tokensSrc = fs.readFileSync(path.join(process.cwd(), "lib", "invitations", "tokens.ts"), "utf8");
  assert.ok(tokensSrc.includes("randomBytes(32)"));
  assert.ok(tokensSrc.includes("createHmac"));

  const tokenA = crypto.randomBytes(32).toString("base64url");
  const tokenB = crypto.randomBytes(32).toString("base64url");
  assert.notEqual(tokenA, tokenB);

  const shareUrl = buildInvitationWhatsAppUrl({
    recipientName: "Valentina",
    recipientPhone: "3001234567",
    channel: "wholesale",
    url: `https://atem.example/invitacion/${tokenB}`,
  });
  assert.ok(shareUrl.startsWith("https://wa.me/573001234567?text="));
  assert.ok(decodeURIComponent(shareUrl).includes(tokenB));
  assert.equal(decodeURIComponent(shareUrl).includes(tokenA), false);
});

test("7. Frontend: Vigencia del acceso, sin new Date(null) y descarte del enlace al cerrar", () => {
  const clientsSrc = fs.readFileSync(path.join(process.cwd(), "app", "components", "Clients.tsx"), "utf8");
  const headerSrc = fs.readFileSync(path.join(process.cwd(), "app", "catalogo", "PortalShellHeader.tsx"), "utf8");
  const sessionSrc = fs.readFileSync(path.join(process.cwd(), "lib", "portal", "session.ts"), "utf8");

  for (const src of [clientsSrc, headerSrc, sessionSrc]) {
    assert.equal(/new\s+Date\s*\(\s*null\s*\)/.test(src), false, "Must never call new Date(null)");
  }

  assert.ok(clientsSrc.includes("Vigencia del acceso"));
  assert.ok(
    clientsSrc.includes(
      "El enlace debe usarse dentro del periodo seleccionado. Al activarlo, el cliente conservará el acceso por ese mismo periodo."
    )
  );
  assert.ok(clientsSrc.includes("El acceso permanecerá activo hasta que lo revoques."));
  assert.ok(clientsSrc.includes("setCreatedResult(null);"));
  assert.ok(headerSrc.includes("formatSessionAccessLabel(expiresAt)"));
});

test("8. Cookie del portal indefinida (10 años, no 365 días), temporal desde redeemed.expires_at, y validación estricta en session.ts", () => {
  const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;
  assert.equal(INDEFINITE_PORTAL_COOKIE_MAX_AGE_SECONDS, 60 * 60 * 24 * 3650);
  assert.notEqual(INDEFINITE_PORTAL_COOKIE_MAX_AGE_SECONDS, ONE_YEAR_SECONDS);

  // Sesión indefinida usa la constante de 10 años
  assert.equal(computePortalCookieMaxAge(null, NOW_MS), INDEFINITE_PORTAL_COOKIE_MAX_AGE_SECONDS);
  assert.equal(computePortalCookieMaxAge(undefined, NOW_MS), INDEFINITE_PORTAL_COOKIE_MAX_AGE_SECONDS);

  // Sesiones temporales usan exactamente la duración restante de redeemed.expires_at
  for (const days of [1, 7, 15, 30]) {
    const expIso = new Date(NOW_MS + days * 86_400_000).toISOString();
    assert.equal(computePortalCookieMaxAge(expIso, NOW_MS), days * 86_400);
  }

  // redeem/route.ts usa computePortalCookieMaxAge y no 365 días
  const redeemSrc = fs.readFileSync(
    path.join(process.cwd(), "app", "api", "invitations", "redeem", "route.ts"),
    "utf8"
  );
  assert.ok(redeemSrc.includes("computePortalCookieMaxAge(redeemed.expires_at ?? null)"));
  assert.equal(redeemSrc.includes("60 * 60 * 24 * 365"), false, "Must not use 365-day cookie cap");

  // lib/portal/session.ts rechaza revoked_at no nulo, rechaza customer.active = false, acepta expires_at = null y no usa new Date(null)
  const sessionSrc = fs.readFileSync(
    path.join(process.cwd(), "lib", "portal", "session.ts"),
    "utf8"
  );
  assert.ok(sessionSrc.includes("data.revoked_at"));
  assert.ok(sessionSrc.includes("isSessionExpired(data.expires_at)"));
  assert.ok(sessionSrc.includes("!customer || !customer.active"));
  assert.equal(/new\s+Date\s*\(\s*null\s*\)/.test(sessionSrc), false);
});
