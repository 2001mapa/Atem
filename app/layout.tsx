import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./cart.css";
import "./inventory.css";
import "./mobile.css";
import "./suppliers-v2.css";
import "./beads.css";
import "./catalog-v2.css";
import "./bead-detail.css";
import "./atem-splash.css";
import "./brand-logo.css";
import "./mobile-app.css";
import AtemSplash from "./components/AtemSplash";

export const metadata: Metadata = {
  title: "ATEM | Oro Laminado",
  description: "Demo de gestión comercial ATEM",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#151411",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body>
        <AtemSplash />
        {children}
      </body>
    </html>
  );
}
