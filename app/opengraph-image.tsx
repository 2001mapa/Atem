import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const alt = "ATEM Oro Laminado";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  const emblemBuffer = await readFile(
    path.join(process.cwd(), "public", "brand", "atem-emblem-transparent.png"),
  );
  const emblem = `data:image/png;base64,${emblemBuffer.toString("base64")}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#151411",
          color: "#f7f4ee",
          padding: "64px 92px",
        }}
      >
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            border: "1px solid rgba(212, 175, 55, 0.35)",
            borderRadius: 28,
            padding: "56px 72px",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={emblem}
            alt=""
            width="300"
            height="300"
            style={{ objectFit: "contain", marginRight: 64 }}
          />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div
              style={{
                color: "#d4af37",
                fontSize: 24,
                letterSpacing: 8,
                marginBottom: 20,
              }}
            >
              ORO LAMINADO
            </div>
            <div style={{ fontSize: 78, lineHeight: 1, marginBottom: 24 }}>
              ATEM
            </div>
            <div style={{ color: "#c9c2b6", fontSize: 30, lineHeight: 1.35 }}>
              Joyería que acompaña tu estilo
            </div>
            <div style={{ color: "#d4af37", fontSize: 22, marginTop: 30 }}>
              Catálogo detal y mayorista
            </div>
          </div>
        </div>
      </div>
    ),
    size,
  );
}
