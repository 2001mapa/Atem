"use client";

import { ArrowRight, LogOut, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { AdminRole } from "@/lib/auth/admin";

const ROLE_LABELS: Record<AdminRole, string> = {
  owner: "Propietario",
  admin: "Administrador",
  operator: "Operador",
  viewer: "Consulta",
};

export default function AdminSessionChoice({
  fullName,
  role,
  nextPath,
}: {
  fullName: string;
  role: AdminRole;
  nextPath: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const handleSwitchAccount = async () => {
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/admin/logout", { method: "POST" });
      if (!response.ok) {
        throw new Error("LOGOUT_FAILED");
      }
      window.location.assign("/admin/login");
    } catch {
      setError("No pudimos cerrar la sesión actual. Intenta nuevamente.");
      setPending(false);
    }
  };

  return (
    <section
      className="access-panel access-panel--session"
      aria-label="Sesión administrativa activa"
      aria-busy={pending}
    >
      <div className="access-session-top">
        <div className="access-status-icon" aria-hidden="true">
          <ShieldCheck />
        </div>
        <div>
          <span className="access-panel__kicker">Sesión activa</span>
          <h2>Acceso verificado</h2>
        </div>
      </div>

      <div className="access-session-identity">
        <div className="access-session-identity__row">
          <span>Cuenta</span>
          <b>{fullName}</b>
        </div>
        <div className="access-session-identity__row">
          <span>Rol</span>
          <span className="access-session-role">{ROLE_LABELS[role] ?? role}</span>
        </div>
      </div>

      {error && (
        <div className="access-alert access-alert--error" role="alert">
          {error}
        </div>
      )}

      <div className="access-session-actions">
        <Link href={nextPath} className="access-btn-primary">
          <span>Continuar al panel</span>
          <ArrowRight aria-hidden="true" />
        </Link>

        <button
          type="button"
          className="access-btn-secondary"
          disabled={pending}
          onClick={() => void handleSwitchAccount()}
        >
          <LogOut aria-hidden="true" />
          <span>{pending ? "Cerrando sesión…" : "Usar otra cuenta"}</span>
        </button>
      </div>

      <div className="access-panel__footer">
        <Link href="/" className="access-back-link">
          Volver al inicio
        </Link>
      </div>
    </section>
  );
}
