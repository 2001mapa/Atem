import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { isValidPortalPin, normalizePortalPhone } from "./pin.ts";

const read = (...parts) => fs.readFileSync(path.join(process.cwd(), ...parts), "utf8");

test("PIN has exactly 6 digits and Colombian WhatsApp is normalized", () => {
  assert.equal(isValidPortalPin("123456"), true);
  assert.equal(isValidPortalPin("12345"), false);
  assert.equal(isValidPortalPin("12345a"), false);
  assert.equal(normalizePortalPhone("300 123 4567"), "573001234567");
  assert.equal(normalizePortalPhone("+57 300 123 4567"), "573001234567");
});

test("migration 020 hashes PIN, locks after 5 attempts and enforces access expiry", () => {
  const sql = read("supabase", "migrations", "202612050020_customer_portal_pin_login.sql");
  assert.ok(sql.includes("crypt(p_pin, gen_salt('bf', 10))"));
  assert.ok(sql.includes("portal_pin_failed_attempts"));
  assert.ok(sql.includes("v_attempts >= 5"));
  assert.ok(sql.includes("interval '15 minutes'"));
  assert.ok(sql.includes("portal_access_expires_at <= v_now"));
  assert.ok(sql.includes("portal_access_enabled = false"));
  assert.ok(sql.includes("security definer set search_path = public, extensions"));
  assert.ok(sql.includes("to service_role"));
  assert.equal(/delete\s+from|truncate|drop\s+table/i.test(sql), false);
});

test("migration 021 repairs pgcrypto resolution without changing customer data", () => {
  const sql = read("supabase", "migrations", "202612050021_fix_portal_pin_pgcrypto_search_path.sql");
  assert.ok(sql.includes("redeem_customer_invitation_with_pin(text, text, text, text, text)"));
  assert.ok(sql.includes("authenticate_customer_portal_pin(uuid, text, text, text)"));
  assert.equal((sql.match(/set search_path = public, extensions/g) ?? []).length, 2);
  assert.equal(/insert\s+into|update\s+public|delete\s+from|truncate|drop\s+table/i.test(sql), false);
});

test("invitation activation and returning login use the new secure RPCs", () => {
  const redeem = read("app", "api", "invitations", "redeem", "route.ts");
  const login = read("app", "api", "portal", "login", "route.ts");
  const form = read("app", "components", "PublicAccessForm.tsx");
  assert.ok(redeem.includes('admin.rpc("redeem_customer_invitation_with_pin"'));
  assert.ok(login.includes('admin.rpc("authenticate_customer_portal_pin"'));
  assert.ok(form.includes("Ya soy cliente · Entrar con WhatsApp y PIN"));
  assert.ok(form.includes('type="password"'));
});

test("generated-link modal keeps the Listo button visibly dark over legacy first-child styles", () => {
  const clients = read("app", "components", "Clients.tsx");
  const css = read("app", "design-system.css");
  assert.ok(clients.includes('className="reissue-done-btn"'));
  assert.ok(css.includes(".invitation-modal > footer.reissue-modal-footer > button.reissue-done-btn"));
  assert.ok(css.includes("background: var(--obsidian)"));
  assert.ok(css.includes("color: #fff"));
});
