"use client";

import { ArrowRight, CheckCircle2, KeyRound, Phone, ShieldCheck, User } from "lucide-react";
import { FormEvent, useId, useState } from "react";

const messages: Record<string, string> = {
  INVALID_INVITATION: "Este enlace no existe o está incompleto.",
  INVITATION_NOT_FOUND: "Este enlace no existe.",
  INVITATION_REVOKED: "Esta invitación fue revocada por ATEM.",
  INVITATION_EXPIRED: "Esta invitación ya venció. Solicita un nuevo enlace.",
  INVITATION_ALREADY_USED: "Esta invitación ya fue utilizada.",
  INVITATION_RECIPIENT_MISMATCH: "Los datos de contacto no coinciden con el destinatario de esta invitación.",
  INVITATION_CUSTOMER_NOT_FOUND: "No encontramos la cuenta asociada a esta invitación. Comunícate con ATEM.",
  CUSTOMER_CONTACT_CONFLICT: "El WhatsApp o correo ingresado ya pertenece a otra cuenta registrada. Comunícate con ATEM.",
  CUSTOMER_INACTIVE: "Tu cuenta se encuentra inactiva. Comunícate con ATEM.",
  CUSTOMER_NAME_REQUIRED: "Escribe tu nombre completo o el de tu negocio.",
  CUSTOMER_CONTACT_REQUIRED: "Escribe tu WhatsApp o correo electrónico.",
  INVALID_PHONE: "Revisa el número de WhatsApp ingresado.",
  INVALID_EMAIL: "Ingresa un correo electrónico válido.",
  INVALID_PIN: "El PIN debe tener exactamente 6 números.",
  PORTAL_NOT_CONFIGURED: "El acceso privado aún no está conectado al servidor.",
};

export default function InvitationForm({ token, pinRequired }: { token: string; pinRequired: boolean }) {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const [error, setError] = useState("");

  const nameId = useId();
  const phoneId = useId();
  const pinId = useId();
  const pinConfirmId = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/invitations/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, fullName, phone, ...(pinRequired ? { pin } : {}) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "INVITATION_REDEEM_FAILED");
      setSucceeded(true);
      window.location.assign(result.redirectTo || "/catalogo");
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "INVITATION_REDEEM_FAILED";
      setError(messages[code] ?? "No pudimos activar el acceso. Intenta nuevamente.");
      setPending(false);
    }
  };

  const canSubmit = !pending && !succeeded && fullName.trim().length >= 2 && Boolean(phone.trim()) &&
    (!pinRequired || (/^\d{6}$/.test(pin) && pin === pinConfirm));

  return (
    <form className="access-panel" onSubmit={submit} aria-busy={pending || succeeded}>
      <div className="access-panel__head">
        <h2>Activa tu acceso</h2>
        <p className="access-panel__copy">Confirma tus datos para entrar al catálogo.</p>
      </div>

      <div className="access-fields">
        {pinRequired && <div className="access-field">
          <label htmlFor={nameId}>Nombre o negocio</label>
          <div className="access-input-wrap">
            <User aria-hidden="true" />
            <input
              id={nameId}
              required
              minLength={2}
              autoComplete="name"
              disabled={pending || succeeded}
              value={fullName}
              onChange={(event) => {
                setFullName(event.target.value);
                if (error) setError("");
              }}
              placeholder="Tu nombre o negocio"
            />
          </div>
        </div>}

        {pinRequired && <div className="access-field">
          <label htmlFor={phoneId}>WhatsApp</label>
          <div className="access-input-wrap">
            <Phone aria-hidden="true" />
            <input
              id={phoneId}
              inputMode="tel"
              autoComplete="tel"
              disabled={pending || succeeded}
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                if (error) setError("");
              }}
              placeholder="300 000 0000"
            />
          </div>
        </div>}

        <div className="access-field">
          <label htmlFor={pinId}>Crea un PIN de 6 números</label>
          <div className="access-input-wrap">
            <KeyRound aria-hidden="true" />
            <input
              id={pinId}
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={6}
              disabled={pending || succeeded}
              value={pin}
              onChange={(event) => {
                setPin(event.target.value.replace(/\D/g, "").slice(0, 6));
                if (error) setError("");
              }}
              placeholder="••••••"
            />
          </div>
        </div>

        <div className="access-field">
          <label htmlFor={pinConfirmId}>Confirma tu PIN</label>
          <div className="access-input-wrap">
            <KeyRound aria-hidden="true" />
            <input
              id={pinConfirmId}
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={6}
              disabled={pending || succeeded}
              value={pinConfirm}
              onChange={(event) => {
                setPinConfirm(event.target.value.replace(/\D/g, "").slice(0, 6));
                if (error) setError("");
              }}
              placeholder="Repite los 6 números"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="access-alert access-alert--error" role="alert">
          {error}
        </div>
      )}

      {succeeded && (
        <div className="access-alert access-alert--success" role="status">
          <CheckCircle2 aria-hidden="true" />
          <span>Acceso activado. Abriendo tu catálogo…</span>
        </div>
      )}

      <button type="submit" className="access-btn-primary" disabled={!canSubmit}>
        {succeeded ? (
          <>
            <CheckCircle2 aria-hidden="true" />
            <span>Acceso activado</span>
          </>
        ) : pending ? (
          <span>Activando acceso…</span>
        ) : (
          <>
            <span>Entrar al catálogo</span>
            <ArrowRight aria-hidden="true" />
          </>
        )}
      </button>

      <p className="access-panel__note">
        <ShieldCheck aria-hidden="true" />
        <span>
          {pinRequired
            ? "Tu acceso quedará vinculado al canal autorizado por ATEM."
            : "Este dispositivo quedará recordado para tus próximas compras de temporada."}
        </span>
      </p>
    </form>
  );
}
