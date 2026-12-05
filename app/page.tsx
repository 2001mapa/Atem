import Link from "next/link";
import { ArrowRight, UserRound } from "lucide-react";
import PublicAccessForm from "./components/PublicAccessForm";
import { getPortalSession } from "@/lib/portal/session";

export const dynamic = "force-dynamic";

export default async function PublicHomePage() {
  const portalSession = await getPortalSession();

  return (
    <main className="atem-home">
      <div className="atem-home__bg" aria-hidden="true">
        <span className="atem-home__ring atem-home__ring--outer" />
        <span className="atem-home__ring atem-home__ring--inner" />
        <span className="atem-home__watermark" />
      </div>

      <header className="atem-home__header">
        <div className="atem-home__brand">
          <span className="portal-brand-emblem" aria-hidden="true" />
          <b>ATEM</b>
        </div>
      </header>

      <div className="atem-home__grid">
        <section className="atem-home__editorial">
          <span className="atem-home__kicker">ATEM · Oro laminado 18k</span>
          <h1>Tu acceso privado a ATEM</h1>
          <p>Joyería seleccionada para clientes al detal y aliados mayoristas.</p>
          <span className="atem-home__rule" aria-hidden="true" />
        </section>

        <section className="atem-home__card" aria-label="Acceso al catálogo privado">
          <h2>Accede a tu catálogo</h2>
          <p className="atem-home__card-copy">
            Pega el enlace o código que recibiste por WhatsApp.
          </p>

          <PublicAccessForm />

          {portalSession && (
            <div className="atem-home__returning">
              <div className="atem-home__divider" aria-hidden="true">
                <span>o</span>
              </div>
              <p>¿Ya ingresaste anteriormente en este dispositivo?</p>
              <Link href="/catalogo" className="atem-home__returning-link">
                <UserRound aria-hidden="true" />
                <span>
                  <small>Sesión activa</small>
                  Continuar como {portalSession.customerName}
                </span>
                <ArrowRight aria-hidden="true" />
              </Link>
            </div>
          )}

          <p className="atem-home__help">
            ¿No tienes invitación? Solicítala directamente a ATEM.
          </p>
        </section>
      </div>
    </main>
  );
}
