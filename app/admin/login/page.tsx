import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/admin";
import AdminLoginForm from "./AdminLoginForm";

export const dynamic = "force-dynamic";

function safeNextPath(raw: string | undefined) {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/admin";
  if (raw === "/admin/login") return "/admin";
  return raw;
}

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next);
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);

  if (identity) {
    redirect(nextPath);
  }

  return (
    <main className="portal-entry">
      <div className="portal-brand">
        <span className="portal-brand-emblem" />
        <b>ATEM</b>
        <small>Administración</small>
      </div>
      <AdminLoginForm nextPath={nextPath} />
    </main>
  );
}
