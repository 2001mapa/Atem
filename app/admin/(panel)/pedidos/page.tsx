import type { Metadata } from "next";
import { redirect } from "next/navigation";
import OrdersView from "@/app/components/admin/OrdersView";
import { requireAdmin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pedidos",
};

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string }>;
}) {
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) redirect("/admin/login?next=/admin/pedidos");

  const params = await searchParams;
  const initialSearch = typeof params.search === "string" ? params.search.trim().slice(0, 120) : "";

  return <OrdersView role={identity.role} initialSearch={initialSearch} />;
}
