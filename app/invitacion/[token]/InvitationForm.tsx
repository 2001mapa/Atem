"use client";

import { ArrowRight, Check, ShieldCheck } from "lucide-react";
import { FormEvent, useState } from "react";

const messages: Record<string, string> = {
  INVALID_INVITATION: "Este enlace no existe o está incompleto.",
  INVITATION_NOT_FOUND: "Este enlace no existe.",
  INVITATION_REVOKED: "Esta invitación fue revocada por ATEM.",
  INVITATION_EXPIRED: "Esta invitación ya venció. Solicita un nuevo enlace.",
  INVITATION_ALREADY_USED: "Esta invitación ya fue utilizada.",
  CUSTOMER_NAME_REQUIRED: "Escribe tu nombre completo o el de tu negocio.",
  CUSTOMER_CONTACT_REQUIRED: "Escribe tu WhatsApp o correo electrónico.",
  PORTAL_NOT_CONFIGURED: "El acceso privado aún no está conectado al servidor.",
};

export default function InvitationForm({ token }: { token: string }) {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/invitations/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, fullName, phone, email }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "INVITATION_REDEEM_FAILED");
      window.location.assign(result.redirectTo || "/catalogo");
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "INVITATION_REDEEM_FAILED";
      setError(messages[code] ?? "No pudimos activar el acceso. Intenta nuevamente.");
      setPending(false);
    }
  };

  return (
    <form className="portal-invitation-card" onSubmit={submit}>
      <div className="portal-invite-icon">
        <ShieldCheck />
      </div>
      <span className="kicker">Invitación privada</span>
      <h1>Bienvenido a ATEM</h1>
      <p>Activa tu acceso. Los precios autorizados para ti se asignarán automáticamente.</p>
      <label>
        Nombre completo o negocio
        <input
          required
          minLength={2}
          autoComplete="name"
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          placeholder="Tu nombre"
        />
      </label>
      <label>
        WhatsApp
        <input
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          placeholder="300 000 0000"
        />
      </label>
      <div className="portal-divider">
        <span>o</span>
      </div>
      <label>
        Correo electrónico
        <input
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="correo@ejemplo.com"
        />
      </label>
      {error && (
        <div className="portal-form-error" role="alert">
          {error}
        </div>
      )}
      <button
        type="submit"
        disabled={pending || fullName.trim().length < 2 || (!phone.trim() && !email.trim())}
      >
        {pending ? (
          "Activando acceso…"
        ) : (
          <>
            Entrar al catálogo <ArrowRight />
          </>
        )}
      </button>
      <small>
        <Check /> Tu acceso quedará vinculado al canal aprobado por ATEM.
      </small>
    </form>
  );
}
