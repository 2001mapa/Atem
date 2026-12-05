"use client";

import { ArrowLeft, ArrowRight, KeyRound, Phone } from "lucide-react";
import { FormEvent, useState } from "react";
import { extractInvitationToken } from "@/lib/invitations/public-input";

export default function PublicAccessForm({ seasonalFastAccess }: { seasonalFastAccess: boolean }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<"invitation" | "login">("invitation");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    const result = extractInvitationToken(input);
    if (!result.token) {
      setError(result.error ?? "Ingresa una invitación válida.");
      return;
    }
    setPending(true);
    window.location.assign(`/invitacion/${encodeURIComponent(result.token)}`);
  };

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/portal/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, pin }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "CUSTOMER_LOGIN_FAILED");
      window.location.assign(result.redirectTo ?? "/catalogo");
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "CUSTOMER_LOGIN_FAILED";
      setError(
        code === "PIN_LOCKED"
          ? "Demasiados intentos. Espera 15 minutos o comunícate con ATEM."
          : code === "ACCESS_EXPIRED"
            ? "Tu acceso venció. Solicita una nueva invitación a ATEM."
            : "No pudimos validar el WhatsApp y el PIN. Revisa los datos."
      );
      setPending(false);
    }
  };

  if (mode === "login") {
    return (
      <form className="atem-home__form" onSubmit={handleLogin} noValidate>
        <label htmlFor="returning-phone" className="atem-sr-only">Número de WhatsApp</label>
        <div className="atem-home__input-wrap">
          <Phone aria-hidden="true" />
          <input id="returning-phone" inputMode="tel" autoComplete="tel" value={phone}
            onChange={(event) => { setPhone(event.target.value); if (error) setError(""); }}
            placeholder="Número de WhatsApp" />
        </div>
        <label htmlFor="returning-pin" className="atem-sr-only">PIN de 6 números</label>
        <div className="atem-home__input-wrap">
          <KeyRound aria-hidden="true" />
          <input id="returning-pin" type="password" inputMode="numeric" autoComplete="current-password"
            maxLength={6} value={pin}
            onChange={(event) => { setPin(event.target.value.replace(/\D/g, "").slice(0, 6)); if (error) setError(""); }}
            placeholder="PIN de 6 números" />
        </div>
        {error && <div className="portal-form-error" role="alert">{error}</div>}
        <button type="submit" className="atem-home__submit" disabled={pending || !phone.trim() || !/^\d{6}$/.test(pin)}>
          <span>{pending ? "Verificando…" : "Entrar a mi catálogo"}</span><ArrowRight aria-hidden="true" />
        </button>
        <button type="button" className="atem-home__mode-link" onClick={() => { setMode("invitation"); setError(""); }}>
          <ArrowLeft aria-hidden="true" /> Usar una invitación
        </button>
      </form>
    );
  }

  return (
    <form className="atem-home__form" onSubmit={handleSubmit} noValidate>
      <label htmlFor="public-invitation-input" className="atem-sr-only">
        Enlace o código de invitación
      </label>
      <div className="atem-home__input-wrap">
        <KeyRound aria-hidden="true" />
        <input
          id="public-invitation-input"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            if (error) setError("");
          }}
          placeholder="Enlace o código de invitación"
        />
      </div>

      {error && (
        <div className="portal-form-error" role="alert">
          {error}
        </div>
      )}

      <button type="submit" className="atem-home__submit" disabled={pending || !input.trim()}>
        <span>{pending ? "Abriendo catálogo…" : "Abrir catálogo"}</span>
        <ArrowRight aria-hidden="true" />
      </button>
      {!seasonalFastAccess && (
        <>
          <div className="atem-home__divider" aria-hidden="true"><span>o</span></div>
          <button type="button" className="atem-home__returning-choice" onClick={() => { setMode("login"); setError(""); }}>
            Ya soy cliente · Entrar con WhatsApp y PIN
          </button>
        </>
      )}
    </form>
  );
}
