"use client";

import {
  ArrowRight,
  Boxes,
  Check,
  Download,
  FileSpreadsheet,
  Filter,
  ImageIcon,
  MoreHorizontal,
  Plus,
  Search,
  UploadCloud,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { AdminRole } from "@/lib/auth/admin";

type InventoryProduct = {
  id: string;
  name: string;
  category: string;
  retail: number;
  wholesale: number;
  stock: number;
  image: string;
  sku: string;
};

const money = (v: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(v);

function Stat({
  label,
  value,
  delta,
  neutral,
}: {
  label: string;
  value: string;
  delta: string;
  neutral?: boolean;
}) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b>{value}</b>
      <small className={neutral ? "neutral" : ""}>{delta}</small>
    </div>
  );
}

export default function InventoryView({ role = "owner" }: { role?: AdminRole }) {
  const [products] = useState<InventoryProduct[]>([]);
  const [mode, setMode] = useState<"single" | "bulk" | null>(null);
  const [file, setFile] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [category, setCategory] = useState("Aretes");
  const [cost, setCost] = useState("");
  const [margin, setMargin] = useState("45");
  const [stock, setStock] = useState("0");
  const [minStock, setMinStock] = useState("3");
  const canWrite = role !== "viewer";

  const parsedCost = Number(cost || 0);
  const parsedMargin = Math.min(95, Math.max(0, Number(margin || 0)));
  const retail =
    parsedCost > 0
      ? Math.round(parsedCost / (1 - parsedMargin / 100) / 1000) * 1000
      : 0;
  const wholesaleSuggested =
    retail > 0 ? Math.round((retail * 0.7) / 1000) * 1000 : 0;

  const notifyPendingConnection = () => {
    setMode(null);
    setNotice(
      "El guardado de inventario en Supabase aún está pendiente de conexión. No se modificó ningún dato."
    );
    window.setTimeout(() => setNotice(""), 4500);
  };

  useEffect(() => {
    if (!mode) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
    };
  }, [mode]);

  return (
    <div className="app-page inventory-page">
      <div className="page-heading">
        <div>
          <span className="kicker">Productos e inventario</span>
          <h1>Inventario</h1>
          <p>Crea referencias y actualiza existencias sin repetir trabajo</p>
        </div>
        {canWrite && (
          <div className="page-actions inventory-actions">
            <button type="button" onClick={() => setMode("bulk")}>
              <UploadCloud /> Carga masiva
            </button>
            <button type="button" className="dark" onClick={() => setMode("single")}>
              <Plus /> Nuevo producto
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div className="inventory-info-toast" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setNotice("")}>
            <X />
          </button>
        </div>
      )}

      <div className="inventory-stats">
        <Stat label="Referencias activas" value={String(products.length)} delta="Sin referencias aún" neutral />
        <Stat label="Unidades disponibles" value="0" delta="Valor costo $0" neutral />
        <Stat label="Stock bajo" value="0" delta="Sin alertas" neutral />
        <Stat label="Sin movimiento" value="0" delta="Sin alertas" neutral />
      </div>

      {canWrite && (
        <section className="inventory-tools">
          <button type="button" onClick={() => setMode("single")}>
            <span>
              <Plus />
            </span>
            <div>
              <b>Agregar un producto</b>
              <small>Foto, costo, precios y stock inicial</small>
            </div>
            <ArrowRight />
          </button>
          <button type="button" onClick={() => setMode("bulk")}>
            <span>
              <FileSpreadsheet />
            </span>
            <div>
              <b>Importar productos por lote</b>
              <small>Desde Excel o archivo CSV</small>
            </div>
            <ArrowRight />
          </button>
          <button type="button" onClick={() => setMode("bulk")}>
            <span>
              <UploadCloud />
            </span>
            <div>
              <b>Actualizar existencias</b>
              <small>Modifica el stock de muchas referencias</small>
            </div>
            <ArrowRight />
          </button>
        </section>
      )}

      <section className="inventory-list bi-panel">
        <div className="inventory-list-head">
          <div>
            <h2>Productos</h2>
            <p>{products.length} referencias</p>
          </div>
          {products.length > 0 && (
            <div>
              <button type="button">
                <Search /> Buscar referencia
              </button>
              <button type="button">
                <Filter /> Filtros
              </button>
            </div>
          )}
        </div>

        {products.length === 0 ? (
          <div className="inventory-empty-state">
            <div className="inventory-empty-icon" aria-hidden="true">
              <Boxes />
            </div>
            <h3>Tu inventario está vacío</h3>
            <p>Agrega el primer producto de forma individual o mediante una carga masiva</p>
            {canWrite && (
              <button
                type="button"
                className="inventory-empty-cta"
                onClick={() => setMode("single")}
              >
                <Plus /> Agregar primer producto
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="inventory-columns">
              <span>Producto</span>
              <span>Canal</span>
              <span>Precio detal</span>
              <span>Precio mayorista</span>
              <span>Existencias</span>
              <span>Estado</span>
              <span />
            </div>
            {products.map((p) => (
              <div className="inventory-row" key={p.id}>
                <div className="inventory-product">
                  <img src={p.image} alt={p.name} />
                  <span>
                    <b>{p.name}</b>
                    <small>
                      {p.sku} · {p.category}
                    </small>
                  </span>
                </div>
                <span>Ambos</span>
                <b>{money(p.retail)}</b>
                <b>{money(p.wholesale)}</b>
                <span className={p.stock <= 2 ? "stock-low" : ""}>{p.stock} und.</span>
                <span className={p.stock <= 2 ? "status low" : "status"}>
                  {p.stock <= 2 ? "Stock bajo" : "Disponible"}
                </span>
                {canWrite ? (
                  <button type="button" aria-label={`Acciones para ${p.name}`}>
                    <MoreHorizontal />
                  </button>
                ) : (
                  <span aria-hidden="true" />
                )}
              </div>
            ))}
          </>
        )}
      </section>

      {mode && canWrite && (
        <div className="overlay" onMouseDown={() => setMode(null)}>
          <section
            className={`upload-modal ${mode}`}
            role="dialog"
            aria-modal="true"
            aria-label={mode === "single" ? "Agregar producto" : "Carga masiva"}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="modal-sheet-head">
              <button
                type="button"
                className="close"
                aria-label="Cerrar"
                onClick={() => setMode(null)}
              >
                <X />
              </button>
              <span className="modal-kicker">
                {mode === "single" ? "Nueva referencia" : "Importación"}
              </span>
              <h2>{mode === "single" ? "Agregar producto" : "Carga masiva"}</h2>
              <p>
                {mode === "single"
                  ? "Carga la información una vez; ATEM calcula y publica ambos precios"
                  : "Agrega productos nuevos o actualiza existencias con una plantilla"}
              </p>
            </div>
            <div className="modal-sheet-body">
              {mode === "single" ? (
                <>
                  <div className="single-form">
                    <label className="photo-field">
                      <input type="file" accept="image/*" />
                      <ImageIcon />
                      <b>Agregar fotografía</b>
                      <small>PNG o JPG · máximo 8 MB</small>
                    </label>
                    <div className="form-fields">
                      <label>
                        Nombre del producto
                        <input
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Ej. Argollas clásicas 18k"
                        />
                      </label>
                      <div>
                        <label>
                          Referencia
                          <input
                            value={sku}
                            onChange={(e) => setSku(e.target.value)}
                            placeholder="Ej. ARR-0001"
                          />
                        </label>
                        <label>
                          Categoría
                          <select value={category} onChange={(e) => setCategory(e.target.value)}>
                            <option>Aretes</option>
                            <option>Cadenas</option>
                            <option>Tops</option>
                            <option>Insumos</option>
                          </select>
                        </label>
                      </div>
                      <div>
                        <label>
                          Costo unitario
                          <input
                            inputMode="numeric"
                            value={cost ? Number(cost).toLocaleString("es-CO") : ""}
                            onChange={(e) => setCost(e.target.value.replace(/\D/g, ""))}
                            placeholder="Ej. 45.000"
                          />
                        </label>
                        <label>
                          Margen detal
                          <input
                            inputMode="numeric"
                            value={margin ? `${margin}%` : ""}
                            onChange={(e) => setMargin(e.target.value.replace(/\D/g, ""))}
                            placeholder="45%"
                          />
                        </label>
                      </div>
                      <div>
                        <label>
                          Stock inicial
                          <input
                            type="number"
                            min={0}
                            value={stock}
                            onChange={(e) => setStock(e.target.value)}
                          />
                        </label>
                        <label>
                          Stock mínimo
                          <input
                            type="number"
                            min={0}
                            value={minStock}
                            onChange={(e) => setMinStock(e.target.value)}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                  <div className="price-preview">
                    <span>
                      Precio detal sugerido <b>{money(retail)}</b>
                    </span>
                    <span>
                      Precio mayorista sugerido <b>{money(wholesaleSuggested)}</b>
                    </span>
                  </div>
                  <p className="inventory-pending-note">
                    Vista previa del formulario: la persistencia real de inventario en Supabase se
                    conectará en la siguiente fase.
                  </p>
                </>
              ) : (
                <>
                  <div className="bulk-tabs">
                    <button type="button" className="active">
                      Productos y precios
                    </button>
                    <button type="button">Solo existencias</button>
                  </div>
                  <label className={`drop-zone ${file ? "has-file" : ""}`}>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={(e) => setFile(e.target.files?.[0]?.name || "")}
                    />
                    {file ? (
                      <>
                        <Check />
                        <b>{file}</b>
                        <small>Archivo seleccionado</small>
                      </>
                    ) : (
                      <>
                        <UploadCloud />
                        <b>Arrastra tu archivo o selecciónalo</b>
                        <small>Excel o CSV · hasta 5.000 filas</small>
                      </>
                    )}
                  </label>
                  <button type="button" className="template-link">
                    <Download /> Descargar plantilla de ejemplo
                  </button>
                  <div className="import-rules">
                    <b>La plantilla debe incluir</b>
                    <div>
                      <span>
                        <Check />
                        Referencia
                      </span>
                      <span>
                        <Check />
                        Nombre
                      </span>
                      <span>
                        <Check />
                        Costo
                      </span>
                      <span>
                        <Check />
                        Stock
                      </span>
                    </div>
                  </div>
                  <p className="inventory-pending-note">
                    La importación masiva contra Supabase se conectará en la siguiente fase.
                  </p>
                </>
              )}
            </div>
            <footer>
              <button type="button" onClick={() => setMode(null)}>
                Cancelar
              </button>
              {mode === "single" ? (
                <button
                  type="button"
                  className="primary-action"
                  disabled={!name.trim() || !sku.trim()}
                  onClick={notifyPendingConnection}
                >
                  Guardar (conexión pendiente)
                </button>
              ) : (
                <button
                  type="button"
                  className="primary-action"
                  disabled={!file}
                  onClick={notifyPendingConnection}
                >
                  Importar (conexión pendiente)
                </button>
              )}
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
