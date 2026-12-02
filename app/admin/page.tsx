import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export default async function AdminIndexPage() {
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) redirect("/admin/login");
  redirect("/admin/inteligencia");
}
