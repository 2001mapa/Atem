"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  UploadCloud,
  X,
} from "lucide-react";
import { DragEvent, useEffect, useMemo, useRef, useState } from "react";
import type { SupplierSummaryItem } from "@/lib/suppliers/domain";
import type { InvoiceReceptionPreview } from "@/lib/suppliers/invoice-reception";

const TEMPLATE_HREF = "/templates/Plantilla_Recepcion_Factura_ATEM.xlsx";

const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 2,
  }).format(value);

const RECEPTION_ERRORS: Record<string, string> = {
  ONLY_XLSX_ALLOWED: "Solo se aceptan archivos Excel oficiales con extensión .xlsx.",
  INVALID_FILE_SIZE: "El archivo está vacío o supera el tamaño máximo permitido de 5 MB.",
  INVALID_XLSX_FORMAT: "El archivo no corresponde al formato Excel .xlsx oficial.",
  XLSX_MACROS_NOT_ALLOWED: "No se permiten archivos con macros VBA por seguridad.",
  INVALID_SUPPLIER_ID: "Selecciona un proveedor válido.",
  SUPPLIER_NOT_FOUND: "No encontramos el proveedor seleccionado.",
  SUPPLIER_INACTIVE: "El proveedor está inactivo. Actívalo antes de registrar facturas.",
  INVALID_INVOICE_NUMBER: "Ingresa un número de factura válido (1 a 80 caracteres).",
  INVALID_INVOICE_DATE: "Ingresa una fecha de factura válida.",
  INVALID_DUE_DATE: "La fecha de vencimiento ingresada no es válida.",
  DUPLICATE_SUPPLIER_INVOICE:
    "Ya existe una factura activa con ese número para este proveedor.",
  IDEMPOTENCY_KEY_CONFLICT:
    "Conflicto de idempotencia: cierra y vuelve a abrir el formulario para reintentar.",
  INVOICE_VALIDATION_FAILED:
    "La factura contiene errores de validación. Revisa el detalle antes de confirmar.",
  NEW_PRODUCT_DATA_INCOMPLETE:
    "Uno o más productos nuevos no tienen todos los campos obligatorios completos.",
};

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDaysIsoDate(baseDate: string, days: number): string {
  const parsed = new Date(`${baseDate}T00:00:00`);
  if (!Number.isFinite(parsed.getTime()) || days <= 0) return "";
  parsed.setDate(parsed.getDate() + days);
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

type ReceptionResult = {
  purchaseId: string;
  supplierId: string;
  invoiceNumber: string;
  invoiceDate: string;
  total: number;
  itemsCount: number;
  lotsCount: number;
  totalUnits: number;
  newProductsCount: number;
  restockedProductsCount: number;
  idempotentReplay: boolean;
};

export default function ReceiveInvoiceModal({
  open,
  suppliers,
  defaultSupplierId,
  onClose,
  onSuccess,
}: {
  open: boolean;
  suppliers: SupplierSummaryItem[];
  defaultSupplierId: string | null;
  onClose: () => void;
  onSuccess: (supplierId: string, message: string) => Promise<void> | void;
}) {
  const activeSuppliers = useMemo(() => suppliers.filter((s) => s.active), [suppliers]);

  const [supplierId, setSupplierId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(todayIsoDate);
  const [dueDate, setDueDate] = useState("");
  const [dueEdited, setDueEdited] = useState(false);
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState<InvoiceReceptionPreview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [result, setResult] = useState<ReceptionResult | null>(null);
  const idempotencyKeyRef = useRef<string>("");

  const selectedSupplier = useMemo(
    () => activeSuppliers.find((s) => s.id === supplierId) ?? null,
    [activeSuppliers, supplierId]
  );

  useEffect(() => {
    if (!open) return;
    const initialSupplier =
      activeSuppliers.find((s) => s.id === defaultSupplierId)?.id ?? activeSuppliers[0]?.id ?? "";
    const today = todayIsoDate();
    setSupplierId(initialSupplier);
    setInvoiceNumber("");
    setInvoiceDate(today);
    const terms = activeSuppliers.find((s) => s.id === initialSupplier)?.paymentTermsDays ?? 0;
    setDueDate(terms > 0 ? addDaysIsoDate(today, terms) : "");
    setDueEdited(false);
    setNote("");
    setFile(null);
    setPreview(null);
    setErrorMsg("");
    setResult(null);
    idempotencyKeyRef.current = `rec_${crypto.randomUUID()}`;
  }, [open, defaultSupplierId, activeSuppliers]);

  useEffect(() => {
    if (!open || dueEdited) return;
    const terms = selectedSupplier?.paymentTermsDays ?? 0;
    setDueDate(terms > 0 && invoiceDate ? addDaysIsoDate(invoiceDate, terms) : "");
  }, [open, dueEdited, selectedSupplier, invoiceDate]);

  if (!open) return null;

  async function runPreview(targetFile: File) {
    setFile(targetFile);
    setPreview(null);
    setErrorMsg("");
    setResult(null);
    idempotencyKeyRef.current = `rec_${crypto.randomUUID()}`;

    if (!targetFile.name.toLowerCase().endsWith(".xlsx")) {
      setErrorMsg(RECEPTION_ERRORS.ONLY_XLSX_ALLOWED);
      return;
    }

    setPreviewLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", targetFile);
      if (supplierId) formData.append("supplierId", supplierId);
      if (invoiceNumber.trim()) formData.append("invoiceNumber", invoiceNumber.trim());

      const res = await fetch("/api/admin/suppliers/invoices/preview", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          RECEPTION_ERRORS[data.error as string] ?? "No pudimos validar el archivo Excel."
        );
        return;
      }
      setPreview(data.preview as InvoiceReceptionPreview);
    } catch {
      setErrorMsg("Error de red al generar la vista previa de la factura.");
    } finally {
      setPreviewLoading(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) void runPreview(dropped);
  }

  async function handleConfirm() {
    if (confirming || !file || !preview?.canConfirm) return;
    if (!supplierId) {
      setErrorMsg("Selecciona un proveedor activo.");
      return;
    }
    if (!invoiceNumber.trim()) {
      setErrorMsg("Ingresa el número de factura antes de confirmar.");
      return;
    }
    if (!invoiceDate) {
      setErrorMsg("Ingresa la fecha de la factura.");
      return;
    }

    setConfirming(true);
    setErrorMsg("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("supplierId", supplierId);
      formData.append("invoiceNumber", invoiceNumber.trim());
      formData.append("invoiceDate", invoiceDate);
      if (dueDate) formData.append("dueAt", `${dueDate}T23:59:59.000Z`);
      if (note.trim()) formData.append("note", note.trim());
      formData.append("idempotencyKey", idempotencyKeyRef.current || `rec_${crypto.randomUUID()}`);

      const res = await fetch("/api/admin/suppliers/invoices/receive", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const base = RECEPTION_ERRORS[data.error as string] ?? "No pudimos registrar la factura.";
        setErrorMsg(data.diagnosticId ? `${base} (Ref: ${data.diagnosticId})` : base);
        return;
      }

      const rec = data.reception as ReceptionResult;
      setResult(rec);
      await onSuccess(
        supplierId,
        `Factura ${rec.invoiceNumber} registrada: ${rec.totalUnits} und. en ${rec.lotsCount} lotes.`
      );
    } catch {
      setErrorMsg("Error de red al confirmar la recepción de la factura.");
    } finally {
      setConfirming(false);
    }
  }

  const restockLines = preview?.lines.filter((l) => l.kind === "restock") ?? [];
  const newLines = preview?.lines.filter((l) => l.kind === "new") ?? [];

  return (
    <div
      className="sup-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receive-inv-title"
    >
      <div className="sup-modal sup-modal--wide">
        <header className="sup-modal-head">
          <div>
            <h2 id="receive-inv-title">Registrar factura de compra</h2>
            <p className="sup-modal-sub">
              Crea la cuenta por pagar, genera lotes con costo histórico, recalcula costo promedio e
              ingresa unidades al inventario en una sola operación.
            </p>
          </div>
          <button
            type="button"
            className="sup-icon-btn"
            onClick={onClose}
            aria-label="Cerrar ventana"
          >
            <X />
          </button>
        </header>

        {result ? (
          <div className="sup-reception-done">
            <div className="sup-banner is-ok" role="status">
              <span>
                <CheckCircle2 aria-hidden="true" /> Factura <strong>{result.invoiceNumber}</strong>{" "}
                registrada correctamente{result.idempotentReplay ? " (reintento idempotente)" : ""}.
              </span>
            </div>
            <div className="sup-detail-metrics">
              <div>
                <span>Total factura</span>
                <b>{money(result.total)}</b>
              </div>
              <div>
                <span>Unidades recibidas</span>
                <b>{result.totalUnits} und.</b>
              </div>
              <div>
                <span>Lotes creados</span>
                <b>{result.lotsCount}</b>
              </div>
              <div>
                <span>Nuevos / Reabastecidos</span>
                <b>
                  {result.newProductsCount} / {result.restockedProductsCount}
                </b>
              </div>
            </div>
            <div className="sup-modal-actions">
              <button type="button" className="admin-provisional-btn primary" onClick={onClose}>
                Listo
              </button>
            </div>
          </div>
        ) : (
          <div className="sup-modal-form">
            {activeSuppliers.length === 0 ? (
              <div className="sup-form-error" role="alert">
                Debes tener al menos un proveedor activo antes de registrar una factura.
              </div>
            ) : (
              <>
                <div className="sup-form-grid">
                  <label className="sup-field">
                    <span>Proveedor *</span>
                    <select
                      value={supplierId}
                      onChange={(e) => {
                        setSupplierId(e.target.value);
                        setDueEdited(false);
                        setPreview(null);
                      }}
                    >
                      {activeSuppliers.map((sup) => (
                        <option key={sup.id} value={sup.id}>
                          {sup.name}
                          {sup.paymentTermsDays > 0 ? ` (${sup.paymentTermsDays} días)` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="sup-field">
                    <span>Número de factura *</span>
                    <input
                      type="text"
                      value={invoiceNumber}
                      onChange={(e) => {
                        setInvoiceNumber(e.target.value);
                        setPreview(null);
                      }}
                      placeholder="Ej. FAC-2026-0041"
                      maxLength={80}
                      required
                    />
                  </label>
                  <label className="sup-field">
                    <span>Fecha de factura *</span>
                    <input
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                      required
                    />
                  </label>
                  <label className="sup-field">
                    <span>Fecha de vencimiento</span>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => {
                        setDueDate(e.target.value);
                        setDueEdited(true);
                      }}
                    />
                  </label>
                  <label className="sup-field sup-field-full">
                    <span>Nota opcional</span>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Observaciones de entrega, remisión o condiciones"
                      maxLength={500}
                    />
                  </label>
                </div>

                <div className="sup-template-bar">
                  <span>
                    <FileSpreadsheet aria-hidden="true" /> Usa la plantilla oficial dedicada para
                    recepción de facturas (no modifica el formato del catálogo).
                  </span>
                  <a href={TEMPLATE_HREF} download className="admin-provisional-btn secondary">
                    <Download aria-hidden="true" /> Descargar plantilla
                  </a>
                </div>

                <label
                  className={`sup-dropzone ${dragging ? "is-dragging" : ""}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={handleDrop}
                >
                  <input
                    type="file"
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(e) => {
                      const picked = e.target.files?.[0];
                      if (picked) void runPreview(picked);
                    }}
                  />
                  <UploadCloud aria-hidden="true" />
                  <div>
                    <strong>
                      {file ? file.name : "Arrastra el archivo .xlsx de la factura o selecciónalo"}
                    </strong>
                    <span>
                      {previewLoading
                        ? "Validando líneas contra el inventario actual…"
                        : "Solo .xlsx sin macros (máx. 5 MB). Vista previa antes de guardar."}
                    </span>
                  </div>
                </label>

                {errorMsg && (
                  <div className="sup-form-error" role="alert">
                    {errorMsg}
                  </div>
                )}

                {preview && (
                  <div className="sup-preview-box">
                    <div className="sup-detail-metrics">
                      <div>
                        <span>Reabastecidos</span>
                        <b>{preview.restockCount}</b>
                      </div>
                      <div>
                        <span>Productos nuevos</span>
                        <b>{preview.newProductsCount}</b>
                      </div>
                      <div>
                        <span>Unidades a agregar</span>
                        <b>{preview.totalUnits} und.</b>
                      </div>
                      <div>
                        <span>Total factura</span>
                        <b>{money(preview.totalAmount)}</b>
                      </div>
                    </div>

                    {preview.errors.length > 0 && (
                      <div className="sup-form-error" role="alert">
                        <strong>Errores detectados ({preview.errors.length}):</strong>
                        <ul className="sup-issue-list">
                          {preview.errors.slice(0, 12).map((err, idx) => (
                            <li key={idx}>
                              Fila {err.row}
                              {err.sku ? ` (${err.sku})` : ""}: {err.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {preview.warnings.length > 0 && (
                      <div className="sup-warning-box" role="status">
                        <strong>
                          <AlertTriangle aria-hidden="true" /> Advertencias ({preview.warnings.length}
                          ):
                        </strong>
                        <ul className="sup-issue-list">
                          {preview.warnings.slice(0, 10).map((warn, idx) => (
                            <li key={idx}>
                              Fila {warn.row}
                              {warn.sku ? ` (${warn.sku})` : ""}: {warn.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {restockLines.length > 0 && (
                      <div className="sup-preview-section">
                        <h4>Referencias existentes que serán reabastecidas ({restockLines.length})</h4>
                        <div className="sup-table-wrap">
                          <table className="sup-preview-table">
                            <thead>
                              <tr>
                                <th>SKU / Producto</th>
                                <th>+Und.</th>
                                <th>Costo ant.</th>
                                <th>Costo lote</th>
                                <th>Prom. est.</th>
                                <th>Detal actual</th>
                                <th>May. actual</th>
                                <th>Total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {restockLines.map((line) => (
                                <tr key={line.sku}>
                                  <td>
                                    <strong>{line.sku}</strong>
                                    <small>{line.name}</small>
                                  </td>
                                  <td>+{line.quantity}</td>
                                  <td>{money(line.previousCost)}</td>
                                  <td>{money(line.unitCost)}</td>
                                  <td>{money(line.estimatedAverageCost)}</td>
                                  <td>{money(line.currentRetailPrice ?? 0)}</td>
                                  <td>{money(line.currentWholesalePrice ?? 0)}</td>
                                  <td>
                                    <b>{money(line.lineTotal)}</b>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {newLines.length > 0 && (
                      <div className="sup-preview-section">
                        <h4>Productos nuevos a crear ({newLines.length})</h4>
                        <div className="sup-table-wrap">
                          <table className="sup-preview-table">
                            <thead>
                              <tr>
                                <th>SKU / Producto</th>
                                <th>Categoría</th>
                                <th>+Und.</th>
                                <th>Costo lote</th>
                                <th>Detal</th>
                                <th>Mayorista</th>
                                <th>Total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {newLines.map((line) => (
                                <tr key={line.sku}>
                                  <td>
                                    <strong>{line.sku}</strong>
                                    <small>{line.name}</small>
                                  </td>
                                  <td>{line.category}</td>
                                  <td>+{line.quantity}</td>
                                  <td>{money(line.unitCost)}</td>
                                  <td>{money(line.retailPrice)}</td>
                                  <td>{money(line.wholesalePrice)}</td>
                                  <td>
                                    <b>{money(line.lineTotal)}</b>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="sup-modal-actions">
                  <button
                    type="button"
                    className="admin-provisional-btn secondary"
                    onClick={onClose}
                    disabled={confirming}
                  >
                    Cancelar
                  </button>
                  {file && !preview && !previewLoading && (
                    <button
                      type="button"
                      className="admin-provisional-btn secondary"
                      onClick={() => void runPreview(file)}
                    >
                      Revalidar archivo
                    </button>
                  )}
                  <button
                    type="button"
                    className="admin-provisional-btn primary"
                    onClick={() => void handleConfirm()}
                    disabled={
                      confirming ||
                      previewLoading ||
                      !preview?.canConfirm ||
                      !supplierId ||
                      !invoiceNumber.trim() ||
                      !invoiceDate
                    }
                  >
                    {confirming ? "Registrando factura…" : "Confirmar recepción"}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
