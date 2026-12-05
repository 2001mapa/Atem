import Link from "next/link";
import { ArrowRight, UserRound } from "lucide-react";
import PublicAccessForm from "./components/PublicAccessForm";
import { getPortalSession } from "@/lib/portal/session";
import { getPortalAccessMode } from "@/lib/portal/access-mode";

export const dynamic = "force-dynamic";

export default async function PublicHomePage() {
  const portalSession = await getPortalSession();
  const accessMode = await getPortalAccessMode();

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
          <h2>Explora el catálogo ATEM</h2>
          <p className="atem-home__card-copy">
            Compra al detal sin invitación o entra con tu enlace mayorista.
          </p>

          <Link href="/catalogo" className="atem-home__submit atem-home__retail-link">
            <span>Ver catálogo Detal</span>
            <ArrowRight aria-hidden="true" />
          </Link>

          <div className="atem-home__divider" aria-hidden="true"><span>Mayoristas</span></div>

          <PublicAccessForm seasonalFastAccess={accessMode.seasonalWholesaleFastAccess} />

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
            Las invitaciones son exclusivas para clientes mayoristas.
          </p>
        </section>
      </div>
    </main>
  );
}
