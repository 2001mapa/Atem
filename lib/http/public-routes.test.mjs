import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

function readAppFile(...segments) {
  return fs.readFileSync(path.join(process.cwd(), ...segments), "utf8");
}

test("1. Public home (/) has zero links or references to /admin, /admin/login, lock icon, or admin copy", () => {
  const home = readAppFile("app", "page.tsx");
  const form = readAppFile("app", "components", "PublicAccessForm.tsx");
  const combined = `${home}\n${form}`;

  assert.equal(/\/admin\b/i.test(combined), false, "Public home must not contain /admin links");
  assert.equal(/\/admin\/login/i.test(combined), false, "Public home must not contain /admin/login");
  assert.equal(/Acceso administrativo/i.test(combined), false, "Must not render Acceso administrativo");
  assert.equal(/Entrar como administrador/i.test(combined), false, "Must not render Entrar como administrador");
  assert.equal(/Solo personal autorizado/i.test(combined), false, "Must not render Solo personal autorizado");
  assert.equal(/\bLock\b/.test(home), false, "Public home must not render administrative Lock icon");

  // Client invitation flow remains intact
  assert.ok(home.includes("PublicAccessForm"), "Public home must render PublicAccessForm");
  assert.ok(home.includes('href="/catalogo"'), "Public home must expose the public Detal catalog");
  assert.ok(home.includes("invitaciones son exclusivas para clientes mayoristas"), "Public home must explain wholesale invitations");
  assert.ok(form.includes("extractInvitationToken"), "PublicAccessForm must preserve invitation flow");
});

test("1b. Public home securely continues an active customer session", () => {
  const home = readAppFile("app", "page.tsx");
  assert.ok(home.includes("getPortalSession"));
  assert.ok(home.includes("portalSession &&"));
  assert.ok(home.includes('href="/catalogo"'));
  assert.ok(home.includes("Continuar como {portalSession.customerName}"));
});

test("2. Customer portal (/catalogo and /catalogo/pedidos) contains zero administrative links", () => {
  const files = [
    readAppFile("app", "catalogo", "page.tsx"),
    readAppFile("app", "catalogo", "PortalShellHeader.tsx"),
    readAppFile("app", "catalogo", "PortalCatalogClient.tsx"),
    readAppFile("app", "catalogo", "pedidos", "page.tsx"),
    readAppFile("app", "catalogo", "pedidos", "PortalOrdersClient.tsx"),
  ];

  for (const src of files) {
    assert.equal(/href=["']\/admin/i.test(src), false, "Customer portal must not link to /admin");
    assert.equal(/\/admin\/login/i.test(src), false, "Customer portal must not reference /admin/login");
  }
});

test("3. Invitation pages (/invitacion/*) contain zero administrative links", () => {
  const files = [
    readAppFile("app", "invitacion", "[token]", "page.tsx"),
    readAppFile("app", "invitacion", "[token]", "InvitationForm.tsx"),
  ];

  for (const src of files) {
    assert.equal(/href=["']\/admin/i.test(src), false, "Invitation page must not link to /admin");
    assert.equal(/\/admin\/login/i.test(src), false, "Invitation page must not reference /admin/login");
  }
});

test("4. /admin and /admin/login remain intact, protected by middleware + requireAdmin + noindex, and / never redirects admins", () => {
  const middleware = readAppFile("middleware.ts");
  const adminIndex = readAppFile("app", "admin", "page.tsx");
  const adminLayout = readAppFile("app", "admin", "layout.tsx");
  const adminPanelLayout = readAppFile("app", "admin", "(panel)", "layout.tsx");
  const adminLoginPage = readAppFile("app", "admin", "login", "page.tsx");

  // Middleware protects /admin/* and /api/admin/* while allowing /admin/login, and never intercepts /
  assert.ok(middleware.includes('matcher: ["/admin/:path*", "/api/admin/:path*"]'));
  assert.ok(middleware.includes('const isAdminLogin = pathname === "/admin/login"'));
  assert.ok(middleware.includes("if (isAdminRoute && !isAdminLogin && !user)"));

  // /admin redirects based on requireAdmin
  assert.ok(adminIndex.includes("requireAdmin("));
  assert.ok(adminIndex.includes('redirect("/admin/login")'));
  assert.ok(adminIndex.includes('redirect("/admin/inteligencia")'));

  // /admin layout preserves noindex, nofollow
  assert.ok(adminLayout.includes("index: false"));
  assert.ok(adminLayout.includes("follow: false"));

  // /admin/(panel)/layout protects panel routes
  assert.ok(adminPanelLayout.includes("requireAdmin("));

  // /admin/login remains accessible directly
  assert.ok(adminLoginPage.includes("AdminLoginForm"));
});
