import type { Metadata } from "next";
import { redirect } from "next/navigation";
import SuppliersView from "@/app/components/admin/SuppliersView";
import { requireAdmin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Proveedores",
};

export default async function AdminSuppliersPage() {
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) redirect("/admin/login?next=/admin/proveedores");

  return <SuppliersView role={identity.role} />;
}
