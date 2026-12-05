import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const read = (...segments) => fs.readFileSync(path.join(process.cwd(), ...segments), "utf8");

test("migration 022 preserves PIN infrastructure and adds reversible seasonal switches", () => {
  const sql = read("supabase", "migrations", "202612050022_seasonal_portal_access.sql");
  assert.match(sql, /seasonal_wholesale_fast_access boolean not null default false/i);
  assert.match(sql, /public_retail_catalog_enabled boolean not null default false/i);
  assert.match(sql, /set public_retail_catalog_enabled = true,[\s\S]*seasonal_wholesale_fast_access = true/i);
  assert.match(sql, /start_public_retail_session/i);
  assert.match(sql, /security definer/i);
  assert.match(sql, /revoke all on function public\.start_public_retail_session/i);
  assert.match(sql, /grant execute[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /drop\s+(table|column)|truncate/i);
  assert.match(sql, /set seasonal_wholesale_fast_access = false/i);
});

test("public retail browsing identifies the customer before the first cart mutation", () => {
  const page = read("app", "catalogo", "page.tsx");
  const client = read("app", "catalogo", "PortalCatalogClient.tsx");
  const route = read("app", "api", "portal", "retail", "session", "route.ts");
  assert.match(page, /isPublicRetail/);
  assert.match(page, /PublicRetailHeader/);
  assert.match(client, /pendingCartActionRef/);
  assert.match(client, /\/api\/portal\/retail\/session/);
  assert.match(client, /¿A nombre de quién lo guardamos\?/);
  assert.match(route, /start_public_retail_session/);
});

test("ordering-only retail sessions cannot expose private order history", () => {
  const session = read("lib", "portal", "session.ts");
  const orders = read("app", "api", "portal", "orders", "route.ts");
  const order = read("app", "api", "portal", "orders", "[id]", "route.ts");
  const ordersPage = read("app", "catalogo", "pedidos", "page.tsx");
  assert.match(session, /accessScope/);
  assert.match(orders, /PORTAL_HISTORY_REQUIRES_VERIFIED_ACCESS/);
  assert.match(order, /PORTAL_HISTORY_REQUIRES_VERIFIED_ACCESS/);
  assert.match(ordersPage, /session\.accessScope !== "full"/);
});

test("seasonal wholesale invitations omit PIN only under the server-controlled flag", () => {
  const form = read("app", "invitacion", "[token]", "InvitationForm.tsx");
  const redeem = read("app", "api", "invitations", "redeem", "route.ts");
  const access = read("lib", "portal", "access-mode.ts");
  const adminInvitations = read("app", "api", "admin", "invitations", "route.ts");
  assert.match(form, /pinRequired/);
  assert.match(redeem, /invitationRequiresPin/);
  assert.match(redeem, /redeem_customer_invitation_with_pin/);
  assert.match(redeem, /redeem_customer_invitation/);
  assert.match(access, /invitation\.channel !== "wholesale"/);
  assert.match(access, /seasonal_wholesale_fast_access/);
  assert.match(adminInvitations, /normalizePortalPhone/);
  assert.match(adminInvitations, /channel !== "wholesale"/);
});
