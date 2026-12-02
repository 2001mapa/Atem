import type { Metadata } from "next";
import { redirect } from "next/navigation";
import IntelligenceView from "@/app/components/admin/IntelligenceView";
import { requireAdmin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Inteligencia",
};

export default async function AdminIntelligencePage() {
  const { identity } = await requireAdmin(["owner", "admin", "operator", "viewer"]);
  if (!identity) redirect("/admin/login?next=/admin/inteligencia");

  return <IntelligenceView role={identity.role} />;
}
