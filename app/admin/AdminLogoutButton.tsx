"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";

export default function AdminLogoutButton() {
  const [pending, setPending] = useState(false);

  const logout = async () => {
    setPending(true);
    try {
      await fetch("/api/admin/logout", { method: "POST" });
    } finally {
      window.location.assign("/admin/login");
    }
  };

  return (
    <button
      type="button"
      className="admin-logout-btn"
      aria-label="Cerrar sesión"
      title="Cerrar sesión"
      disabled={pending}
      onClick={logout}
    >
      <LogOut aria-hidden="true" />
      <span>{pending ? "Saliendo…" : "Cerrar sesión"}</span>
    </button>
  );
}
