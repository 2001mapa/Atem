import { ArrowRight, Lock, MessageCircle, ShieldCheck } from "lucide-react";
import Link from "next/link";
import PublicAccessForm from "./components/PublicAccessForm";

export default function PublicHomePage() {
  return (
    <main className="portal-entry public-landing">
      <div className="portal-brand public-landing-brand">
        <span className="portal-brand-emblem" aria-hidden="true" />
        <div className="public-landing-wordmark">
          <b>ATEM</b>
          <small>Oro Laminado</small>
        </div>
      </div>

      <section className="portal-invitation-card public-landing-card">
        <span className="kicker">Joyería en oro laminado 18k</span>
        <h1>ATEM Oro Laminado</h1>
        <p>
          Piezas seleccionadas con acabado duradero, diseño sobrio y atención personalizada para
          clientes al detal y aliados mayoristas.
        </p>

        <div className="public-access-section">
          <div className="public-access-head">
            <ShieldCheck aria-hidden="true" />
            <div>
              <h2>Soy cliente</h2>
              <p>Usa el enlace privado o código de invitación que te envió ATEM.</p>
            </div>
          </div>

          <PublicAccessForm />

          <div className="public-client-notice" role="note">
            <MessageCircle aria-hidden="true" />
            <p>Si aún no tienes invitación, solicítala directamente a ATEM por WhatsApp.</p>
          </div>
        </div>

        <div className="public-access-divider" role="separator" aria-hidden="true" />

        <div className="public-admin-section">
          <span className="public-admin-note">Exclusivo para personal autorizado de ATEM</span>
          <Link href="/admin/login" className="public-admin-cta">
            <Lock aria-hidden="true" />
            <span>Entrar como administrador</span>
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </section>
    </main>
  );
}
