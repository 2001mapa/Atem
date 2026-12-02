import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Clients from "@/app/components/Clients";
import { requireAdmin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Clientes",
};

export default async function AdminClientsPage() {
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) redirect("/admin/login?next=/admin/clientes");

  return <Clients />;
}
