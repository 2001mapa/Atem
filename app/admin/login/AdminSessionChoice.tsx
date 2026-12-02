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
    <section className="portal-invitation-card admin-session-card" aria-label="Sesión administrativa activa">
      <div className="portal-invite-icon">
        <ShieldCheck />
      </div>
      <span className="kicker">Sesión detectada</span>
      <h1>Ya hay una sesión administrativa activa en este dispositivo.</h1>
      <p>
        Conectado como <b>{fullName}</b> ({ROLE_LABELS[role] ?? role}). Elige si deseas entrar al
        panel o iniciar sesión con otra cuenta.
      </p>

      {error && (
        <div className="portal-form-error" role="alert">
          {error}
        </div>
      )}

      <div className="admin-session-actions">
        <Link href={nextPath} className="admin-session-primary">
          <span>Continuar al panel</span>
          <ArrowRight aria-hidden="true" />
        </Link>

        <button
          type="button"
          className="admin-session-secondary"
          disabled={pending}
          onClick={() => void handleSwitchAccount()}
        >
          <LogOut aria-hidden="true" />
          <span>{pending ? "Cerrando sesión…" : "Usar otra cuenta"}</span>
        </button>
      </div>

      <div className="admin-login-footer">
        <Link href="/">Volver al inicio</Link>
      </div>
    </section>
  );
}
