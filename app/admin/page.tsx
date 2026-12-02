import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/admin";
import Clients from "@/app/components/Clients";
import AdminLogoutButton from "./AdminLogoutButton";

export const dynamic = "force-dynamic";

const ROLE_LABELS: Record<string, string> = {
  owner: "Propietario",
  admin: "Administrador",
  operator: "Operador",
  viewer: "Consulta",
};

export default async function AdminPage() {
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);

  if (!identity) {
    redirect("/admin/login?next=/admin");
  }

  return (
    <main className="admin-shell-page">
      <header className="customer-catalog-header admin-shell-header">
        <div className="portal-brand">
          <span className="portal-brand-emblem" />
          <span>
            <b>ATEM</b>
            <small>Panel administrativo</small>
          </span>
        </div>
        <div className="admin-shell-actions">
          <div className="admin-shell-user">
            <b>{identity.fullName}</b>
            <span>{ROLE_LABELS[identity.role] ?? identity.role}</span>
          </div>
          <Link href="/" className="admin-shell-link">
            Demo
          </Link>
          <AdminLogoutButton />
        </div>
      </header>
      <Clients />
    </main>
  );
}
