import type { Metadata } from "next";
import { redirect } from "next/navigation";
import InventoryView from "@/app/components/admin/InventoryView";
import { requireAdmin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Inventario",
};

export default async function AdminInventoryPage() {
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) redirect("/admin/login?next=/admin/inventario");

  return <InventoryView role={identity.role} />;
}
