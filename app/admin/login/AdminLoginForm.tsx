"use client";

import { ArrowRight, Eye, EyeOff, Lock, Mail } from "lucide-react";
import Link from "next/link";
import { FormEvent, useId, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

export default function AdminLoginForm({ nextPath }: { nextPath: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const emailId = useId();
  const passwordId = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");

    let supabase;
    try {
      supabase = createBrowserSupabaseClient();
    } catch {
      setError("La autenticación de Supabase aún no está configurada en este entorno.");
      setPending(false);
      return;
    }

    try {
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (authError) {
        setError("Correo o contraseña incorrectos. Verifica tus credenciales.");
        setPending(false);
        return;
      }

      const sessionRes = await fetch("/api/admin/session", { cache: "no-store" });
      const sessionData = await sessionRes.json().catch(() => ({ authenticated: false }));

      if (!sessionRes.ok || !sessionData.authenticated) {
        await supabase.auth.signOut().catch(() => {});
        setError("Tu cuenta no tiene un perfil administrativo activo en ATEM.");
        setPending(false);
        return;
      }

      const safeTarget =
        nextPath &&
        nextPath.startsWith("/admin/") &&
        !nextPath.startsWith("//") &&
        !nextPath.includes("\\") &&
        nextPath !== "/admin/login" &&
        !nextPath.startsWith("/admin/login?")
          ? nextPath
          : "/admin/inteligencia";
      window.location.assign(safeTarget);
    } catch {
      setError("No pudimos iniciar sesión en este momento. Intenta nuevamente.");
      setPending(false);
    }
  };

  const canSubmit = !pending && Boolean(email.trim()) && password.length >= 6;

  return (
    <form className="access-panel" onSubmit={submit} aria-busy={pending}>
      <div className="access-panel__head">
        <span className="access-panel__kicker">Acceso seguro</span>
        <h2>Inicia sesión</h2>
        <p className="access-panel__copy">Usa tu cuenta autorizada de ATEM.</p>
      </div>

      <div className="access-fields">
        <div className="access-field">
          <label htmlFor={emailId}>Correo electrónico</label>
          <div className="access-input-wrap">
            <Mail aria-hidden="true" />
            <input
              id={emailId}
              type="email"
              required
              autoComplete="email"
              disabled={pending}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (error) setError("");
              }}
              placeholder="admin@atem.com"
            />
          </div>
        </div>

        <div className="access-field">
          <label htmlFor={passwordId}>Contraseña</label>
          <div className="access-input-wrap access-input-wrap--password">
            <Lock aria-hidden="true" />
            <input
              id={passwordId}
              type={showPassword ? "text" : "password"}
              required
              minLength={6}
              autoComplete="current-password"
              disabled={pending}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (error) setError("");
              }}
              placeholder="••••••••"
            />
            <button
              type="button"
              className="access-password-toggle"
              aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
              aria-pressed={showPassword}
              disabled={pending}
              onClick={() => setShowPassword((value) => !value)}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="access-alert access-alert--error" role="alert">
          {error}
        </div>
      )}

      <button type="submit" className="access-btn-primary" disabled={!canSubmit}>
        {pending ? (
          <span>Verificando acceso…</span>
        ) : (
          <>
            <span>Entrar al panel</span>
            <ArrowRight aria-hidden="true" />
          </>
        )}
      </button>

      <div className="access-panel__footer">
        <Link href="/" className="access-back-link">
          Volver al inicio
        </Link>
        <p className="access-panel__note access-panel__note--compact">
          <Lock aria-hidden="true" />
          <span>Acceso exclusivo para personal autorizado.</span>
        </p>
      </div>
    </form>
  );
}
