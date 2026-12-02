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
    <main className="portal-entry">
      <div className="portal-brand">
        <span className="portal-brand-emblem" />
        <b>ATEM</b>
        <small>Administración</small>
      </div>
      {identity ? (
        <AdminSessionChoice
          fullName={identity.fullName}
          role={identity.role}
          nextPath={nextPath}
        />
      ) : (
        <AdminLoginForm nextPath={nextPath} />
      )}
    </main>
  );
}
