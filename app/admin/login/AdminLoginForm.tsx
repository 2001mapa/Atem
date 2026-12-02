"use client";

import { ArrowRight, Eye, EyeOff, Lock } from "lucide-react";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/browser";

export default function AdminLoginForm({ nextPath }: { nextPath: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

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

  return (
    <form className="portal-invitation-card admin-login-card" onSubmit={submit}>
      <div className="portal-invite-icon">
        <Lock />
      </div>
      <span className="kicker">Acceso administrativo</span>
      <h1>Panel ATEM</h1>
      <p>Ingresa con tu cuenta autorizada para administrar clientes, invitaciones y precios.</p>

      <label>
        Correo electrónico
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="admin@atem.com"
        />
      </label>

      <label>
        Contraseña
        <div className="admin-password-field">
          <input
            type={showPassword ? "text" : "password"}
            required
            minLength={6}
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••••"
          />
          <button
            type="button"
            className="admin-password-toggle"
            aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
            onClick={() => setShowPassword((value) => !value)}
          >
            {showPassword ? <EyeOff /> : <Eye />}
          </button>
        </div>
      </label>

      {error && (
        <div className="portal-form-error" role="alert">
          {error}
        </div>
      )}

      <button type="submit" disabled={pending || !email.trim() || password.length < 6}>
        {pending ? (
          "Verificando acceso…"
        ) : (
          <>
            Iniciar sesión <ArrowRight />
          </>
        )}
      </button>

      <div className="admin-login-footer">
        <Link href="/">Volver al inicio</Link>
      </div>
    </form>
  );
}
