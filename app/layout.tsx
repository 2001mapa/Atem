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
import "./clients.css";
import "./portal.css";
import "./design-system.css";
import AtemSplash from "./components/AtemSplash";

const productionHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
  ? process.env.NEXT_PUBLIC_SITE_URL
  : productionHost
    ? `https://${productionHost}`
    : "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "ATEM Oro Laminado | Joyería con estilo",
    template: "%s | ATEM Oro Laminado",
  },
  description:
    "Descubre el catálogo de ATEM Oro Laminado: joyas, cadenas, aretes, tops e insumos con opciones para clientes al detal y mayoristas.",
  applicationName: "ATEM Oro Laminado",
  keywords: [
    "ATEM",
    "oro laminado",
    "joyería",
    "joyería mayorista",
    "joyas al detal",
    "cadenas",
    "aretes",
    "balines",
  ],
  authors: [{ name: "ATEM Oro Laminado" }],
  creator: "ATEM Oro Laminado",
  publisher: "ATEM Oro Laminado",
  category: "Joyería",
  alternates: { canonical: "/" },
  icons: {
    icon: [{ url: "/brand/atem-emblem-transparent.png", type: "image/png" }],
    shortcut: "/brand/atem-emblem-transparent.png",
    apple: "/brand/atem-emblem-transparent.png",
  },
  openGraph: {
    type: "website",
    locale: "es_CO",
    url: "/",
    siteName: "ATEM Oro Laminado",
    title: "ATEM Oro Laminado | Joyería con estilo",
    description:
      "Explora nuestro catálogo de joyería en oro laminado para clientes al detal y mayoristas.",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "ATEM Oro Laminado",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "ATEM Oro Laminado | Joyería con estilo",
    description:
      "Explora nuestro catálogo de joyería en oro laminado para clientes al detal y mayoristas.",
    images: ["/opengraph-image"],
  },
  robots: {
    index: true,
    follow: true,
  },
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
