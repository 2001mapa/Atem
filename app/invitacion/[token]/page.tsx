import Link from "next/link";
import { ArrowLeft, PackageCheck, ShieldAlert, Tag } from "lucide-react";
import { hashInvitationToken, isValidTokenFormat } from "@/lib/invitations/tokens";
import { invitationRequiresPin } from "@/lib/portal/access-mode";
import InvitationForm from "./InvitationForm";

export const dynamic = "force-dynamic";

export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const validFormat = Boolean(token && isValidTokenFormat(token));
  const pinRequired = validFormat
    ? await invitationRequiresPin(hashInvitationToken(token))
    : true;

  return (
    <main className="access-shell invitation-access-shell">
      <div className="access-bg" aria-hidden="true">
        <span className="access-ring access-ring--outer" />
        <span className="access-ring access-ring--inner" />
        <span className="access-watermark" />
      </div>

      <header className="access-header">
        <Link href="/" className="access-brand" aria-label="ATEM, volver al inicio">
          <span className="portal-brand-emblem" aria-hidden="true" />
          <b>ATEM</b>
          <small>Oro laminado 18k</small>
        </Link>
      </header>

      <div className="access-grid">
        <section className="access-editorial">
          <span className="access-kicker">Invitación privada</span>
          <h1>Tu catálogo ATEM está listo</h1>
          <p className="access-lead">
            Activa tu acceso para ver los precios asignados a tu canal.
          </p>
          <span className="access-rule" aria-hidden="true" />
          <ul className="access-benefits" aria-label="Beneficios de tu acceso privado">
            <li>
              <Tag aria-hidden="true" />
              <span>Precios personalizados</span>
            </li>
            <li>
              <PackageCheck aria-hidden="true" />
              <span>Inventario disponible</span>
            </li>
          </ul>
        </section>

        {validFormat ? (
          <InvitationForm token={token} pinRequired={pinRequired} />
        ) : (
          <section className="access-panel access-panel--invalid" role="alert">
            <div className="access-status-icon access-status-icon--error" aria-hidden="true">
              <ShieldAlert />
            </div>
            <span className="access-panel__kicker">Enlace no disponible</span>
            <h2>Este enlace no existe</h2>
            <p className="access-panel__copy">
              Verifica que hayas abierto el enlace completo enviado por ATEM o solicita una nueva
              invitación.
            </p>
            <Link href="/" className="access-btn-primary">
              <ArrowLeft aria-hidden="true" />
              <span>Volver al inicio</span>
            </Link>
          </section>
        )}
      </div>
    </main>
  );
}
