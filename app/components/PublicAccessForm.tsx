"use client";

import { ArrowRight, KeyRound } from "lucide-react";
import { FormEvent, useState } from "react";
import { extractInvitationToken } from "@/lib/invitations/public-input";

export default function PublicAccessForm() {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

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

  return (
    <form className="public-invite-form" onSubmit={handleSubmit} noValidate>
      <label htmlFor="public-invitation-input">
        Enlace o código de invitación
        <div className="public-invite-input-wrap">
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
            placeholder="Pega tu enlace o código de invitación"
          />
        </div>
      </label>

      {error && (
        <div className="portal-form-error" role="alert">
          {error}
        </div>
      )}

      <button type="submit" className="public-client-cta" disabled={pending || !input.trim()}>
        <span>{pending ? "Abriendo invitación…" : "Abrir invitación"}</span>
        <ArrowRight aria-hidden="true" />
      </button>
    </form>
  );
}
