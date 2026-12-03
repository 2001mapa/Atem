import Link from "next/link";
import { LineChart, Package, Users } from "lucide-react";
import { requireAdmin } from "@/lib/auth/admin";
import AdminLoginForm from "./AdminLoginForm";
import AdminSessionChoice from "./AdminSessionChoice";

export const dynamic = "force-dynamic";

function safeAdminNextPath(raw: string | undefined) {
  if (!raw || raw.startsWith("//") || raw.includes("\\")) {
    return "/admin/inteligencia";
  }
  const isExactAdmin = raw === "/admin";
  const isAdminSubpath = raw.startsWith("/admin/");
  if (!isExactAdmin && !isAdminSubpath) {
    return "/admin/inteligencia";
  }
  if (
    isExactAdmin ||
    raw === "/admin/login" ||
    raw.startsWith("/admin/login/") ||
    raw.startsWith("/admin/login?")
  ) {
    return "/admin/inteligencia";
  }
  return raw;
}

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const nextPath = safeAdminNextPath(params.next);
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);

  return (
    <main className="access-shell admin-access-shell">
      <div className="access-bg" aria-hidden="true">
        <span className="access-grid-pattern" />
        <span className="access-watermark" />
      </div>

      <header className="access-header">
        <Link href="/" className="access-brand" aria-label="ATEM, volver al inicio">
          <span className="portal-brand-emblem" aria-hidden="true" />
          <b>ATEM</b>
          <small>Administración</small>
        </Link>
      </header>

      <div className="access-grid">
        <section className="access-editorial">
          <span className="access-kicker">Panel administrativo</span>
          <h1>Control claro para operar ATEM</h1>
          <span className="access-rule" aria-hidden="true" />

          <ul className="admin-access-modules" aria-label="Áreas de gestión administrativa">
            <li>
              <span className="admin-access-module-icon" aria-hidden="true">
                <Users />
              </span>
              <span>Clientes e invitaciones</span>
            </li>
            <li>
              <span className="admin-access-module-icon" aria-hidden="true">
                <Package />
              </span>
              <span>Inventario y pedidos</span>
            </li>
            <li>
              <span className="admin-access-module-icon" aria-hidden="true">
                <LineChart />
              </span>
              <span>Inteligencia del negocio</span>
            </li>
          </ul>

          <div className="admin-access-motif" aria-hidden="true">
            <span className="admin-access-motif__bar admin-access-motif__bar--a" />
            <span className="admin-access-motif__bar admin-access-motif__bar--b" />
            <span className="admin-access-motif__bar admin-access-motif__bar--c" />
          </div>
        </section>

        {identity ? (
          <AdminSessionChoice
            fullName={identity.fullName}
            role={identity.role}
            nextPath={nextPath}
          />
        ) : (
          <AdminLoginForm nextPath={nextPath} />
        )}
      </div>
    </main>
  );
}
