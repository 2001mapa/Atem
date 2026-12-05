import { redirect } from "next/navigation";
import { getPortalSession } from "@/lib/portal/session";
import PortalShellHeader from "../PortalShellHeader";
import PortalOrdersClient from "./PortalOrdersClient";

export const dynamic = "force-dynamic";

export default async function CustomerOrdersPage() {
  const session = await getPortalSession();
  if (!session) redirect("/");
  if (session.accessScope !== "full") redirect("/catalogo");

  return (
    <main className="customer-catalog-page portal-orders-page">
      <PortalShellHeader
        customerName={session.customerName}
        channel={session.channel}
        customerPhone={session.customerPhone}
        customerEmail={session.customerEmail}
        expiresAt={session.expiresAt}
      />

      <PortalOrdersClient
        customerName={session.customerName}
        channel={session.channel}
      />
    </main>
  );
}
