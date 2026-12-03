"use client";

import { Boxes, ChartNoAxesCombined, ClipboardList, Handshake, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import AdminLogoutButton from "@/app/admin/AdminLogoutButton";
import AdminAlertsBell from "@/app/components/admin/AdminAlertsBell";
import type { AdminRole } from "@/lib/auth/admin";

const NAV_ITEMS = [
  { href: "/admin/inteligencia", label: "Inteligencia", Icon: ChartNoAxesCombined },
  { href: "/admin/pedidos", label: "Pedidos", Icon: ClipboardList },
  { href: "/admin/clientes", label: "Clientes", Icon: Users },
  { href: "/admin/inventario", label: "Inventario", Icon: Boxes },
  { href: "/admin/proveedores", label: "Proveedores", Icon: Handshake },
] as const;

const ROLE_LABELS: Record<AdminRole, string> = {
  owner: "Propietario",
  admin: "Administrador",
  operator: "Operador",
  viewer: "Consulta",
};

export default function AdminNavigation({
  fullName,
  role,
}: {
  fullName: string;
  role: AdminRole;
}) {
  const pathname = usePathname();
  const activeItem =
    NAV_ITEMS.find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`)) ??
    NAV_ITEMS[0];

  return (
    <header className="topbar admin-topbar">
      <Link href="/admin/inteligencia" className="brand" aria-label="ATEM Panel administrativo">
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-text">
          <b>ATEM</b>
          <small>Administración</small>
        </span>
      </Link>

      <span className="mobile-view-title">{activeItem.label}</span>

      <nav className="admin-nav" aria-label="Navegación administrativa">
        {NAV_ITEMS.map(({ href, label, Icon }) => {
          const isActive = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              className={isActive ? "active" : ""}
              aria-current={isActive ? "page" : undefined}
            >
              <Icon strokeWidth={1.7} />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="header-actions admin-header-actions">
        <AdminAlertsBell />
        <div className="admin-shell-user">
          <b>{fullName}</b>
          <span>{ROLE_LABELS[role] ?? role}</span>
        </div>
        <AdminLogoutButton />
      </div>
    </header>
  );
}
