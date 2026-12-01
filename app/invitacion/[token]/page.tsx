import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { isValidTokenFormat } from "@/lib/invitations/tokens";
import InvitationForm from "./InvitationForm";

export const dynamic = "force-dynamic";

export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const validFormat = Boolean(token && isValidTokenFormat(token));

  return (
    <main className="portal-entry">
      <div className="portal-brand">
        <span className="portal-brand-emblem" />
        <b>ATEM</b>
        <small>Oro laminado</small>
      </div>
      {validFormat ? (
        <InvitationForm token={token} />
      ) : (
        <section className="portal-invitation-card portal-invalid-card" role="alert">
          <div className="portal-invite-icon error">
            <ShieldAlert />
          </div>
          <span className="kicker">Enlace no disponible</span>
          <h1>Este enlace no existe</h1>
          <p>
            Verifica que hayas abierto el enlace completo enviado por ATEM o solicita una nueva
            invitación.
          </p>
          <Link href="/" className="portal-back-link">
            Ir al inicio
          </Link>
        </section>
      )}
    </main>
  );
}
