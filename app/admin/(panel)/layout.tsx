import { redirect } from "next/navigation";
import AdminNavigation from "@/app/components/admin/AdminNavigation";
import { requireAdmin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export default async function AdminPanelLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);

  if (!identity) {
    redirect("/admin/login");
  }

  return (
    <div className="admin-panel-shell">
      <AdminNavigation fullName={identity.fullName} role={identity.role} />
      <main className="admin-panel-main">{children}</main>
    </div>
  );
}
