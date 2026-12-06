"use client";

import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  ImageIcon,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { DragEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AdminRole } from "@/lib/auth/admin";
import { compressImageForUpload } from "@/lib/inventory/client-image-compress";
import { MAX_PRODUCT_IMAGE_BYTES } from "@/lib/inventory/images";
import { canManageInventory, isValidProductImageUrl, MAX_DESCRIPTION_LENGTH, type ImportIssue } from "@/lib/inventory/import-validator";
import type { InventorySummary } from "@/lib/inventory/valuation";
import { getAdminProductStatusInfo } from "@/lib/inventory/visibility";

type WholesaleTier = {
  minimumQuantity: number;
  unitPrice: number;
};

type ProductLotTrace = {
  id: string;
  lotCode: string;
  supplierName: string | null;
  invoiceNumber: string | null;
  receivedAt: string;
  initialQuantity: number;
  remainingQuantity: number;
  consumedQuantity: number;
  unitCost: number;
};

type AdminProduct = {
  id: string;
  sku: string;
  name: string;
  description: string;
  category: string;
  imageUrl: string | null;
  cost: number;
  retailPrice: number;
  wholesalePrice: number;
  wholesaleMinimum: number;
  onHand: number;
  reserved: number;
  available: number;
  active: boolean;
  tiers: WholesaleTier[];
  lots?: ProductLotTrace[];
  untrackedLegacyUnits?: number;
};

type BulkPreview = {
  totalRows: number;
  validProducts: number;
  newCount: number;
  updateCount: number;
  errorRowsCount: number;
  validTiersCount: number;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  canImport: boolean;
};

type BulkState = "selecting" | "validating" | "ready" | "importing" | "completed" | "error";

type TierDraft = {
  minimumQuantity: string;
  unitPrice: string;
};

const TEMPLATE_HREF = "/templates/Plantilla_Carga_Catalogo_ATEM.xlsx";
const DEFAULT_CATEGORIES = [
  "Aretes",
  "Topos",
  "Dijes",
  "Cadenas",
  "Collares",
  "Pulseras",
  "Tobilleras",
  "Anillos",
  "Balines",
  "Herrajes",
  "Candongas",
  "Juegos",
] as const;

function canonicalCategoryKey(name: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (normalized.length > 3 && normalized.endsWith("s")) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

function mergeCategories(serverCats: string[]): string[] {
  const seen = new Map<string, string>();
  for (const cat of DEFAULT_CATEGORIES) {
    seen.set(canonicalCategoryKey(cat), cat);
  }
  for (const raw of serverCats) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = canonicalCategoryKey(clean);
    if (!seen.has(key)) {
      seen.set(key, clean);
    }
  }
  return Array.from(seen.values());
}

const money = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);

const EMPTY_SUMMARY: InventorySummary = {
  totalCount: 0,
  activeCount: 0,
  availableUnits: 0,
  reservedUnits: 0,
  costCapital: 0,
  retailPotentialValue: 0,
  wholesalePotentialValue: 0,
  retailPotentialGrossProfit: 0,
  wholesalePotentialGrossProfit: 0,
  lowStockCount: 0,
};

const BULK_STATE_LABELS: Record<BulkState, string> = {
  selecting: "Seleccionando archivo",
  validating: "Validando",
  ready: "Listo para importar",
  importing: "Importando",
  completed: "Importación completada",
  error: "Error",
};

const BULK_ERROR_MESSAGES: Record<string, string> = {
  ONLY_XLSX_ALLOWED: "Solo se aceptan archivos Excel oficiales con extensión .xlsx.",
  INVALID_FILE_SIZE: "El archivo está vacío o supera el tamaño máximo permitido de 5 MB.",
  INVALID_XLSX_FORMAT: "El archivo no corresponde al formato Excel .xlsx oficial.",
  XLSX_MACROS_NOT_ALLOWED: "No se permiten archivos con macros VBA por seguridad.",
  IMPORT_VALIDATION_FAILED: "Existen errores críticos en el archivo. Corrígelos antes de importar.",
  BULK_IMPORT_FAILED: "No pudimos completar la importación en Supabase. No se guardó ningún cambio.",
};

const IMAGE_UPLOAD_ERRORS: Record<string, string> = {
  FILE_TOO_LARGE: "La imagen supera el límite máximo de 8 MB.",
  UNSUPPORTED_IMAGE_TYPE: "Solo se aceptan imágenes JPEG, PNG o WebP.",
  INVALID_IMAGE_SIGNATURE: "El archivo no corresponde a una imagen JPEG, PNG o WebP válida.",
  EMPTY_FILE: "El archivo seleccionado está vacío.",
  IMAGE_UPLOAD_FAILED: "No pudimos subir la imagen a Storage. Intenta nuevamente.",
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function InventoryView({ role = "owner" }: { role?: AdminRole }) {
  const canWrite = canManageInventory(role);

  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [categories, setCategories] = useState<string[]>([...DEFAULT_CATEGORIES]);
  const [summary, setSummary] = useState<InventorySummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [selectedProduct, setSelectedProduct] = useState<AdminProduct | null>(null);

  // Estado del formulario individual (crear / editar)
  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<AdminProduct | null>(null);
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [cost, setCost] = useState("");
  const [retailPrice, setRetailPrice] = useState("");
  const [wholesalePrice, setWholesalePrice] = useState("");
  const [wholesaleMinimum, setWholesaleMinimum] = useState("1");
  const [initialStock, setInitialStock] = useState("0");
  const [imageUrl, setImageUrl] = useState("");
  const [originalImageUrl, setOriginalImageUrl] = useState<string | null>(null);
  const [uploadedImagePath, setUploadedImagePath] = useState<string | null>(null);
  const [uploadedFileMeta, setUploadedFileMeta] = useState<{ name: string; size: number } | null>(
    null
  );
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  const [imageDragging, setImageDragging] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [active, setActive] = useState(true);
  const [tiers, setTiers] = useState<TierDraft[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  // Estado de carga masiva Excel
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkState, setBulkState] = useState<BulkState>("selecting");
  const [bulkFile, setBulkFile] = useState<File | null>(null);
  const [bulkPreview, setBulkPreview] = useState<BulkPreview | null>(null);
  const [bulkError, setBulkError] = useState("");
  const [bulkResult, setBulkResult] = useState<{
    totalCount: number;
    createdCount: number;
    updatedCount: number;
    tiersCount: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setListError("");
    try {
      const res = await fetch("/api/admin/products", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setListError("No pudimos cargar el inventario en este momento.");
        return;
      }
      const nextProducts = (json.products ?? []) as AdminProduct[];
      setProducts(nextProducts);
      setSummary((json.summary ?? EMPTY_SUMMARY) as InventorySummary);
      const serverCats = Array.isArray(json.categories) ? (json.categories as string[]) : [];
      setCategories(mergeCategories(serverCats));
      setSelectedProduct((prev) =>
        prev ? (nextProducts.find((p) => p.id === prev.id) ?? null) : null
      );
    } catch {
      setListError("No pudimos conectar con el servidor de inventario.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (!formOpen && !bulkOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [formOpen, bulkOpen]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(""), 4500);
  };

  const openCreateForm = () => {
    setEditingProduct(null);
    setSku("");
    setName("");
    setDescription("");
    setCategory("");
    setCost("");
    setRetailPrice("");
    setWholesalePrice("");
    setWholesaleMinimum("1");
    setInitialStock("0");
    setImageUrl("");
    setOriginalImageUrl(null);
    setUploadedImagePath(null);
    setUploadedFileMeta(null);
    setImageError("");
    setActive(true);
    setTiers([]);
    setFieldErrors({});
    setFormError("");
    setFormOpen(true);
  };

  const openEditForm = (product: AdminProduct) => {
    setEditingProduct(product);
    setSku(product.sku);
    setName(product.name);
    setDescription(product.description);
    setCategory(product.category);
    setCost(String(product.cost));
    setRetailPrice(String(product.retailPrice));
    setWholesalePrice(String(product.wholesalePrice));
    setWholesaleMinimum(String(product.wholesaleMinimum));
    setInitialStock(String(product.onHand));
    setImageUrl(product.imageUrl ?? "");
    setOriginalImageUrl(product.imageUrl ?? null);
    setUploadedImagePath(null);
    setUploadedFileMeta(null);
    setImageError("");
    setActive(product.active);
    setTiers(
      product.tiers.map((t) => ({
        minimumQuantity: String(t.minimumQuantity),
        unitPrice: String(t.unitPrice),
      }))
    );
    setFieldErrors({});
    setFormError("");
    setFormOpen(true);
  };

  const openBulkModal = () => {
    setBulkState("selecting");
    setBulkFile(null);
    setBulkPreview(null);
    setBulkError("");
    setBulkResult(null);
    setBulkOpen(true);
  };

  const handleImageFileSelected = async (rawFile: File) => {
    if (!canWrite || uploadingImage) return;
    setImageError("");

    const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
    if (!allowed.has(rawFile.type)) {
      setImageError(IMAGE_UPLOAD_ERRORS.UNSUPPORTED_IMAGE_TYPE);
      return;
    }
    if (rawFile.size <= 0) {
      setImageError(IMAGE_UPLOAD_ERRORS.EMPTY_FILE);
      return;
    }
    if (rawFile.size > MAX_PRODUCT_IMAGE_BYTES) {
      setImageError(IMAGE_UPLOAD_ERRORS.FILE_TOO_LARGE);
      return;
    }

    setUploadingImage(true);
    try {
      const prepared = await compressImageForUpload(rawFile);
      const fd = new FormData();
      fd.append("file", prepared);
      if (editingProduct?.id) {
        fd.append("productId", editingProduct.id);
      }

      const res = await fetch("/api/admin/products/images", {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setImageError(IMAGE_UPLOAD_ERRORS[code] ?? IMAGE_UPLOAD_ERRORS.IMAGE_UPLOAD_FAILED);
        return;
      }

      // Si había una imagen temporal previa subida en esta misma sesión sin guardar, límpiala.
      if (uploadedImagePath && uploadedImagePath !== json.path) {
        void fetch("/api/admin/products/images", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path: uploadedImagePath, productId: editingProduct?.id ?? null }),
        }).catch(() => {});
      }

      setImageUrl(String(json.imageUrl || ""));
      setUploadedImagePath(String(json.path || ""));
      setUploadedFileMeta({ name: prepared.name, size: Number(json.size || prepared.size) });
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next.imageUrl;
        return next;
      });
    } catch {
      setImageError("Error de conexión al subir la imagen. Intenta nuevamente.");
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveImage = async () => {
    if (uploadingImage) return;
    setImageError("");

    // Si es una imagen temporal subida antes de guardar el producto, elimínala de Storage de inmediato.
    if (uploadedImagePath) {
      const pathToDelete = uploadedImagePath;
      setUploadedImagePath(null);
      setUploadedFileMeta(null);
      setImageUrl("");
      await fetch("/api/admin/products/images", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: pathToDelete, productId: editingProduct?.id ?? null }),
      }).catch(() => {});
      return;
    }

    // Si es la imagen guardada de un producto existente, se eliminará de Storage solo al guardar los cambios.
    setUploadedFileMeta(null);
    setImageUrl("");
  };

  const handleSaveProduct = async (event: FormEvent) => {
    event.preventDefault();
    if (!canWrite || saving || uploadingImage) return;
    setSaving(true);
    setFieldErrors({});
    setFormError("");

    const payload = {
      sku: sku.trim().toUpperCase(),
      name: name.trim(),
      description: description.trim(),
      category: category.trim(),
      cost: cost.trim(),
      retailPrice: retailPrice.trim(),
      wholesalePrice: wholesalePrice.trim(),
      wholesaleMinimum: wholesaleMinimum.trim(),
      initialStock: editingProduct ? 0 : initialStock.trim(),
      imageUrl: imageUrl.trim() || null,
      active,
      tiers: tiers
        .filter((t) => t.minimumQuantity.trim() !== "" || t.unitPrice.trim() !== "")
        .map((t) => ({
          minimumQuantity: t.minimumQuantity.trim(),
          unitPrice: t.unitPrice.trim(),
        })),
    };

    try {
      const endpoint = editingProduct
        ? `/api/admin/products/${editingProduct.id}`
        : "/api/admin/products";
      const method = editingProduct ? "PATCH" : "POST";

      const res = await fetch(endpoint, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.fieldErrors && typeof json.fieldErrors === "object") {
          setFieldErrors(json.fieldErrors as Record<string, string>);
        }
        if (json.error === "PRODUCT_SKU_EXISTS") {
          setFieldErrors({ sku: "Ya existe un producto con esta referencia." });
          setFormError("La referencia ya está registrada en esta organización.");
        } else {
          setFormError(
            typeof json.message === "string"
              ? json.message
              : "No pudimos guardar el producto. Verifica los campos."
          );
        }
        return;
      }

      // Al editar, elimina la imagen anterior de Storage ÚNICAMENTE después de que el producto se actualizó.
      if (editingProduct && originalImageUrl && originalImageUrl !== payload.imageUrl) {
        void fetch("/api/admin/products/images", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            previousImageUrl: originalImageUrl,
            productId: editingProduct.id,
            replaced: Boolean(payload.imageUrl),
          }),
        }).catch(() => {});
      }

      setFormOpen(false);
      showNotice(
        editingProduct
          ? `Producto ${payload.sku} actualizado (el inventario actual se conservó intacto).`
          : `Producto ${payload.sku} creado correctamente.`
      );
      await loadProducts();
    } catch {
      setFormError("Error de conexión al guardar el producto.");
    } finally {
      setSaving(false);
    }
  };

  const validateBulkFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setBulkFile(null);
      setBulkPreview(null);
      setBulkState("error");
      setBulkError(BULK_ERROR_MESSAGES.ONLY_XLSX_ALLOWED);
      return;
    }
    setBulkFile(file);
    setBulkPreview(null);
    setBulkResult(null);
    setBulkError("");
    setBulkState("validating");

    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/products/import/preview", {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        setBulkState("error");
        setBulkError(BULK_ERROR_MESSAGES[code] ?? "No pudimos leer o validar el archivo .xlsx.");
        return;
      }

      const preview = json.preview as BulkPreview;
      setBulkPreview(preview);
      setBulkState(preview.canImport ? "ready" : "error");
      if (!preview.canImport && preview.errors.length === 0) {
        setBulkError("El archivo no contiene filas de productos para importar.");
      }
    } catch {
      setBulkState("error");
      setBulkError("Error de red al validar el archivo.");
    }
  };

  const handleBulkCommit = async () => {
    if (!bulkFile || !bulkPreview?.canImport || bulkState === "importing") return;
    setBulkState("importing");
    setBulkError("");

    try {
      const fd = new FormData();
      fd.append("file", bulkFile);
      const res = await fetch("/api/admin/products/import/commit", {
        method: "POST",
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof json.error === "string" ? json.error : "";
        if (json.preview) {
          setBulkPreview(json.preview as BulkPreview);
        }
        // Conserva la vista previa si ocurre un error recuperable.
        setBulkState("error");
        setBulkError(BULK_ERROR_MESSAGES[code] ?? "No pudimos completar la importación.");
        return;
      }

      setBulkResult(json.result);
      setBulkState("completed");
      showNotice(
        `Importación completada: ${json.result.createdCount} nuevos, ${json.result.updatedCount} actualizados.`
      );
      await loadProducts();
    } catch {
      setBulkState("error");
      setBulkError("Error de conexión durante la importación. Intenta nuevamente.");
    }
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) void validateBulkFile(dropped);
  };

  const sortedFilterCategories = useMemo(
    () => [...categories].sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" })),
    [categories]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filterKey = categoryFilter !== "all" ? canonicalCategoryKey(categoryFilter) : null;
    return products.filter((p) => {
      if (filterKey && canonicalCategoryKey(p.category) !== filterKey) return false;
      if (q) {
        const hay = `${p.sku} ${p.name} ${p.category} ${p.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [products, search, categoryFilter]);

  const previewImageOk = Boolean(imageUrl.trim()) && isValidProductImageUrl(imageUrl.trim());
  const numRetail = Number(retailPrice || 0);
  const numWholesale = Number(wholesalePrice || 0);
  const numCost = Number(cost || 0);

  return (
    <div className="app-page inventory-page">
      <div className="page-heading">
        <div>
          <span className="kicker">Productos e inventario</span>
          <h1>Inventario</h1>
          <p>
            Un solo registro por referencia con precios Detal, Mayorista, escalas e inventario
            físico compartido.
          </p>
        </div>
        <div className="page-actions inventory-actions">
          <a
            href={TEMPLATE_HREF}
            download="Plantilla_Carga_Catalogo_ATEM.xlsx"
            className="inv-template-btn"
          >
            <Download aria-hidden="true" />
            <span>Descargar plantilla</span>
          </a>
          {canWrite && (
            <>
              <button type="button" onClick={openBulkModal}>
                <UploadCloud aria-hidden="true" />
                <span>Carga masiva</span>
              </button>
              <button type="button" className="dark" onClick={openCreateForm}>
                <Plus aria-hidden="true" />
                <span>Nuevo producto</span>
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div className="orders-notice" role="status">
          <CheckCircle2 aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {listError && (
        <div className="orders-error" role="alert">
          {listError}
        </div>
      )}

      <section className="inventory-summary-shell" aria-label="Resumen y valoración de inventario">
        <div className="inventory-stats">
          <div className="stat">
            <span>Referencias activas</span>
            <b>{summary.activeCount}</b>
            <small className="neutral">{summary.totalCount} registradas en total</small>
          </div>
          <div className="stat">
            <span>Unidades disponibles</span>
            <b>{summary.availableUnits.toLocaleString("es-CO")}</b>
            <small className="neutral">{summary.reservedUnits} reservadas en pedidos</small>
          </div>
          <div className="stat">
            <span>Capital al costo</span>
            <b>{money(summary.costCapital)}</b>
            <small className="neutral">Costo unitario vigente</small>
          </div>
          <div className="stat">
            <span>Valor potencial Detal</span>
            <b>{money(summary.retailPotentialValue)}</b>
            <small className="neutral">A precio Detal vigente</small>
          </div>
          <div className="stat">
            <span>Valor potencial Mayorista</span>
            <b>{money(summary.wholesalePotentialValue)}</b>
            <small className="neutral">A precio Mayorista base</small>
          </div>
          <div className="stat">
            <span>Stock bajo</span>
            <b>{summary.lowStockCount}</b>
            <small className={summary.lowStockCount > 0 ? "" : "neutral"}>
              {summary.lowStockCount > 0 ? "Referencias con ≤ 2 und." : "Sin alertas"}
            </small>
          </div>
        </div>
        <div className="inventory-valuation-strip">
          <div className="inventory-valuation-profits">
            <span className="inventory-valuation-item">
              <span>Utilidad bruta estimada Detal:</span>
              <b>{money(summary.retailPotentialGrossProfit)}</b>
            </span>
            <span className="inventory-valuation-sep" aria-hidden="true">
              ·
            </span>
            <span className="inventory-valuation-item">
              <span>Utilidad bruta estimada Mayorista:</span>
              <b>{money(summary.wholesalePotentialGrossProfit)}</b>
            </span>
          </div>
          <p className="inventory-valuation-note">
            Valores estimados usando unidades disponibles. No representan ventas realizadas.
          </p>
        </div>
      </section>

      {/* Filtros y tabla/tarjetas */}
      <section className="inventory-list bi-panel">
        <div className="inv-list-toolbar">
          <div className="inv-list-head">
            <div className="inv-list-title">
              <h2>Productos</h2>
              <span className="inv-list-count">
                {filteredProducts.length}{" "}
                {filteredProducts.length === 1 ? "referencia" : "referencias"}
              </span>
            </div>
            <button
              type="button"
              className="inv-refresh-btn"
              disabled={loading}
              onClick={() => void loadProducts()}
            >
              <RefreshCw aria-hidden="true" />
              <span>Actualizar</span>
            </button>
          </div>
          <div className="inv-list-filters">
            <label className="orders-search-wrap">
              <Search aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por referencia, nombre o descripción"
                aria-label="Buscar producto"
              />
            </label>
            <select
              aria-label="Filtrar por categoría"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="all">Todas las categorías</option>
              {sortedFilterCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="orders-empty">Cargando inventario…</div>
        ) : filteredProducts.length === 0 ? (
          <div className="inventory-empty-state">
            <div className="inventory-empty-icon" aria-hidden="true">
              <Boxes />
            </div>
            <h3>Sin productos para mostrar</h3>
            <p>
              Crea tu primera referencia con el formulario individual o importa un archivo usando la
              plantilla oficial de ATEM.
            </p>
            {canWrite && (
              <button type="button" className="inventory-empty-cta" onClick={openCreateForm}>
                <Plus aria-hidden="true" /> Nuevo producto
              </button>
            )}
          </div>
        ) : (
          <div className={`inv-workspace ${selectedProduct ? "has-detail" : ""}`}>
            <div className="inv-cards-list">
              {filteredProducts.map((product) => {
                const statusInfo = getAdminProductStatusInfo({
                  active: product.active,
                  onHand: product.onHand,
                  reserved: product.reserved,
                });
                return (
                  <button
                    key={product.id}
                    type="button"
                    className={`inv-product-card ${selectedProduct?.id === product.id ? "selected" : ""}`}
                    onClick={() => setSelectedProduct(product)}
                  >
                    <div className="inv-product-card-main">
                      {product.imageUrl ? (
                        <img src={product.imageUrl} alt={product.name} className="inv-thumb" />
                      ) : (
                        <span className="inv-thumb inv-thumb--empty" aria-hidden="true">
                          <ImageIcon />
                        </span>
                      )}
                      <div className="inv-product-card-copy">
                        <div className="inv-product-card-head">
                          <b>{product.name}</b>
                          <div className="inv-status-badges">
                            <span className={`inv-status-pill tone-${statusInfo.tone}`}>
                              {statusInfo.primary}
                            </span>
                            {statusInfo.hasReservations && (
                              <span className="inv-status-pill tone-reserved">Con reservas</span>
                            )}
                          </div>
                        </div>
                        <small>
                          {product.sku} · {product.category}
                        </small>
                        <div className="inv-price-badges">
                          <span>
                            Detal: <b>{money(product.retailPrice)}</b>
                          </span>
                          <span>
                            Mayorista: <b>{money(product.wholesalePrice)}</b> (mín.{" "}
                            {product.wholesaleMinimum})
                          </span>
                          <span>
                            Disp.: <b>{product.available}</b>
                            {product.reserved > 0 ? ` (${product.reserved} res.)` : ""}
                          </span>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedProduct && (
              <aside className="inv-detail-panel" aria-label="Detalle del producto">
                <div className="orders-detail-head">
                  <div>
                    <span className="kicker">
                      {selectedProduct.sku} · {selectedProduct.category}
                    </span>
                    <h2>{selectedProduct.name}</h2>
                  </div>
                  <button
                    type="button"
                    className="orders-close-btn"
                    aria-label="Cerrar detalle"
                    onClick={() => setSelectedProduct(null)}
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>

                {selectedProduct.imageUrl && (
                  <img
                    src={selectedProduct.imageUrl}
                    alt={selectedProduct.name}
                    className="inv-detail-image"
                  />
                )}

                <section className="orders-detail-section">
                  <h3>Descripción</h3>
                  <p className="inv-detail-desc">{selectedProduct.description || "Sin descripción."}</p>
                </section>

                <section className="orders-detail-section orders-financial-summary">
                  <h3>Precios y costo</h3>
                  <div>
                    <span>Costo unitario (solo admin)</span>
                    <b>{money(selectedProduct.cost)}</b>
                  </div>
                  <div>
                    <span>Precio Detal</span>
                    <b>{money(selectedProduct.retailPrice)}</b>
                  </div>
                  <div>
                    <span>Precio Mayorista (mín. {selectedProduct.wholesaleMinimum} und.)</span>
                    <b>{money(selectedProduct.wholesalePrice)}</b>
                  </div>
                </section>

                {selectedProduct.tiers.length > 0 && (
                  <section className="orders-detail-section">
                    <h3>Escalas mayoristas</h3>
                    <ul className="orders-items-list">
                      {selectedProduct.tiers.map((tier) => (
                        <li key={tier.minimumQuantity}>
                          <span>Desde {tier.minimumQuantity} und.</span>
                          <strong>{money(tier.unitPrice)}</strong>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section className="orders-detail-section orders-detail-section--last orders-financial-summary">
                  <h3>Inventario compartido</h3>
                  <div>
                    <span>Físico (on_hand)</span>
                    <b>{selectedProduct.onHand} und.</b>
                  </div>
                  <div>
                    <span>Reservado</span>
                    <b>{selectedProduct.reserved} und.</b>
                  </div>
                  <div>
                    <span>Disponible</span>
                    <strong>{selectedProduct.available} und.</strong>
                  </div>
                </section>

                <section className="orders-detail-section orders-detail-section--last">
                  <h3>Origen de existencias</h3>
                  {(!selectedProduct.lots || selectedProduct.lots.length === 0) &&
                  (selectedProduct.untrackedLegacyUnits ?? 0) === 0 ? (
                    <p className="inv-lots-empty">
                      Sin existencias ni lotes registrados para esta referencia.
                    </p>
                  ) : (
                    <ul className="inv-lots-list">
                      {(selectedProduct.lots ?? []).map((lot) => (
                        <li key={lot.id} className="inv-lot-row">
                          <div className="inv-lot-head">
                            <strong>{lot.supplierName ?? "Proveedor"}</strong>
                            <span>
                              {lot.invoiceNumber ? `Fact. ${lot.invoiceNumber}` : lot.lotCode}
                            </span>
                          </div>
                          <div className="inv-lot-meta">
                            <span>
                              {new Date(lot.receivedAt).toLocaleDateString("es-CO", {
                                year: "numeric",
                                month: "short",
                                day: "numeric",
                              })}
                            </span>
                            <span>
                              Inicial: {lot.initialQuantity} · Restante: {lot.remainingQuantity} ·
                              Consumida: {lot.consumedQuantity}
                            </span>
                            <b>{money(lot.unitCost)}</b>
                          </div>
                        </li>
                      ))}
                      {(selectedProduct.untrackedLegacyUnits ?? 0) > 0 && (
                        <li className="inv-lot-row">
                          <div className="inv-lot-head">
                            <strong>Existencia anterior sin lote identificado</strong>
                            <span>Sin proveedor asignado</span>
                          </div>
                          <div className="inv-lot-meta">
                            <span>Inventario previo al control de lotes</span>
                            <b>{selectedProduct.untrackedLegacyUnits} und.</b>
                          </div>
                        </li>
                      )}
                    </ul>
                  )}
                </section>

                {canWrite && (
                  <button
                    type="button"
                    className="orders-btn orders-btn--primary"
                    onClick={() => openEditForm(selectedProduct)}
                  >
                    <Edit3 aria-hidden="true" />
                    <span>Editar producto</span>
                  </button>
                )}
              </aside>
            )}
          </div>
        )}
      </section>

      {/* Modal Formulario Individual (A–E) */}
      {formOpen && canWrite && (
        <div className="overlay inv-overlay" onMouseDown={() => !saving && setFormOpen(false)}>
          <form
            className="inv-modal"
            role="dialog"
            aria-modal="true"
            aria-label={editingProduct ? "Editar producto" : "Nuevo producto"}
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={handleSaveProduct}
          >
            <header className="inv-modal-head">
              <div>
                <span className="kicker">
                  {editingProduct ? "Editar referencia" : "Nuevo producto"}
                </span>
                <h2>{editingProduct ? `Editar ${editingProduct.sku}` : "Crear producto"}</h2>
              </div>
              <button
                type="button"
                className="orders-close-btn"
                aria-label="Cerrar formulario"
                disabled={saving}
                onClick={() => setFormOpen(false)}
              >
                <X aria-hidden="true" />
              </button>
            </header>

            <div className="inv-modal-body">
              {formError && (
                <div className="orders-error" role="alert">
                  {formError}
                </div>
              )}

              {/* A. Información básica */}
              <fieldset className="inv-fieldset">
                <legend>A. Información básica</legend>
                <div className="inv-grid-2">
                  <label>
                    Referencia *
                    <input
                      required
                      maxLength={64}
                      value={sku}
                      onChange={(e) => setSku(e.target.value)}
                      placeholder="Ej. ARR-1001"
                    />
                    {fieldErrors.sku && <span className="inv-field-err">{fieldErrors.sku}</span>}
                  </label>

                  <label>
                    Categoría *
                    <input
                      required
                      list="atem-categories-list"
                      maxLength={80}
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      placeholder="Ej. Aretes"
                    />
                    <datalist id="atem-categories-list">
                      {categories.map((cat) => (
                        <option key={cat} value={cat} />
                      ))}
                    </datalist>
                    <small className="inv-help-text">
                      Selecciona una categoría existente o escribe una nueva.
                    </small>
                    {fieldErrors.category && (
                      <span className="inv-field-err">{fieldErrors.category}</span>
                    )}
                  </label>
                </div>

                <label>
                  Nombre *
                  <input
                    required
                    maxLength={160}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ej. Argollas Brisa en oro laminado 18k"
                  />
                  {fieldErrors.name && <span className="inv-field-err">{fieldErrors.name}</span>}
                </label>

                <label>
                  <span className="inv-label-row">
                    <span>Descripción *</span>
                    <small className="inv-char-count">
                      {description.length} / {MAX_DESCRIPTION_LENGTH}
                    </small>
                  </span>
                  <textarea
                    required
                    rows={4}
                    maxLength={MAX_DESCRIPTION_LENGTH}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Material, acabado, medida, cierre y presentación…"
                  />
                  <small className="inv-help-text">
                    Incluye material, acabado, tamaño, tipo de cierre, unidad de venta y cualquier
                    característica importante para el cliente.
                  </small>
                  {fieldErrors.description && (
                    <span className="inv-field-err">{fieldErrors.description}</span>
                  )}
                </label>
              </fieldset>

              {/* B. Precios */}
              <fieldset className="inv-fieldset">
                <legend>B. Precios (COP)</legend>
                <div className="inv-grid-2">
                  <label>
                    Costo unitario (solo admin) *
                    <input
                      required
                      type="number"
                      min={0}
                      step="1"
                      value={cost}
                      onChange={(e) => setCost(e.target.value)}
                      placeholder="48000"
                    />
                    {numCost > 0 && <small className="inv-money-hint">{money(numCost)}</small>}
                    {fieldErrors.cost && <span className="inv-field-err">{fieldErrors.cost}</span>}
                  </label>

                  <label>
                    Precio Detal *
                    <input
                      required
                      type="number"
                      min={1}
                      step="1"
                      value={retailPrice}
                      onChange={(e) => setRetailPrice(e.target.value)}
                      placeholder="89000"
                    />
                    {numRetail > 0 && <small className="inv-money-hint">{money(numRetail)}</small>}
                    {fieldErrors.retailPrice && (
                      <span className="inv-field-err">{fieldErrors.retailPrice}</span>
                    )}
                  </label>

                  <label>
                    Precio Mayorista *
                    <input
                      required
                      type="number"
                      min={1}
                      step="1"
                      value={wholesalePrice}
                      onChange={(e) => setWholesalePrice(e.target.value)}
                      placeholder="68000"
                    />
                    {numWholesale > 0 && (
                      <small className="inv-money-hint">{money(numWholesale)}</small>
                    )}
                    {fieldErrors.wholesalePrice && (
                      <span className="inv-field-err">{fieldErrors.wholesalePrice}</span>
                    )}
                  </label>

                  <label>
                    Cantidad mínima mayorista *
                    <input
                      required
                      type="number"
                      min={1}
                      step="1"
                      value={wholesaleMinimum}
                      onChange={(e) => setWholesaleMinimum(e.target.value)}
                      placeholder="Ej. 2 o 50 para balines"
                    />
                    {fieldErrors.wholesaleMinimum && (
                      <span className="inv-field-err">{fieldErrors.wholesaleMinimum}</span>
                    )}
                  </label>
                </div>
              </fieldset>

              {/* C. Inventario */}
              <fieldset className="inv-fieldset">
                <legend>C. Inventario</legend>
                <div className="inv-grid-2">
                  {editingProduct ? (
                    <div className="inv-stock-readonly">
                      <span>Inventario actual (protegido en edición)</span>
                      <b>
                        {editingProduct.onHand} físico · {editingProduct.reserved} reservado ·{" "}
                        {editingProduct.available} disponible
                      </b>
                      <small>Editar el producto no sobrescribe las existencias actuales.</small>
                    </div>
                  ) : (
                    <label>
                      Stock inicial *
                      <input
                        required
                        type="number"
                        min={0}
                        step="1"
                        value={initialStock}
                        onChange={(e) => setInitialStock(e.target.value)}
                      />
                      <small className="inv-help-text">
                        Se registrará con movimiento “Carga inicial”.
                      </small>
                      {fieldErrors.initialStock && (
                        <span className="inv-field-err">{fieldErrors.initialStock}</span>
                      )}
                    </label>
                  )}

                  <label className="inv-toggle-field">
                    <span>Publicado en catálogo</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={active}
                      className={`inv-switch ${active ? "on" : "off"}`}
                      onClick={() => setActive((v) => !v)}
                    >
                      {active ? "Publicado en catálogo" : "Oculto manualmente"}
                    </button>
                    <small className="inv-help-text">
                      Puedes ocultarlo manualmente aunque tenga existencias. Si se agota, el sistema
                      lo ocultará automáticamente hasta que vuelva a tener unidades disponibles.
                    </small>
                  </label>
                </div>
              </fieldset>

              {/* D. Imagen */}
              <fieldset className="inv-fieldset">
                <legend>D. Fotografía del producto</legend>

                <input
                  ref={imageInputRef}
                  type="file"
                  className="atem-sr-only"
                  aria-label="Seleccionar imagen del producto"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploadingImage}
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    if (selected) void handleImageFileSelected(selected);
                    e.target.value = "";
                  }}
                />

                {previewImageOk ? (
                  <div className="inv-photo-preview-card">
                    <div className="inv-photo-square">
                      <img src={imageUrl.trim()} alt="Vista previa del producto" />
                      {uploadingImage && (
                        <div className="inv-photo-uploading" role="status">
                          Subiendo imagen…
                        </div>
                      )}
                    </div>
                    <div className="inv-photo-preview-info">
                      <b>
                        {uploadedFileMeta
                          ? uploadedFileMeta.name
                          : "Fotografía actual del producto"}
                      </b>
                      <small>
                        {uploadingImage
                          ? "Optimizando y subiendo a Supabase Storage…"
                          : uploadedFileMeta
                            ? `WebP/imagen optimizada · ${formatFileSize(uploadedFileMeta.size)}`
                            : "JPG, PNG o WebP · máx. 8 MB"}
                      </small>
                      <div className="inv-photo-preview-actions">
                        <button
                          type="button"
                          className="orders-btn orders-btn--secondary"
                          disabled={uploadingImage}
                          onClick={() => imageInputRef.current?.click()}
                        >
                          <UploadCloud aria-hidden="true" />
                          <span>Cambiar imagen</span>
                        </button>
                        <button
                          type="button"
                          className="orders-btn orders-btn--danger-subtle"
                          disabled={uploadingImage}
                          onClick={() => void handleRemoveImage()}
                        >
                          <Trash2 aria-hidden="true" />
                          <span>Eliminar imagen</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={0}
                    className={`inv-photo-dropzone ${imageDragging ? "dragging" : ""} ${uploadingImage ? "uploading" : ""}`}
                    onClick={() => !uploadingImage && imageInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if ((e.key === "Enter" || e.key === " ") && !uploadingImage) {
                        e.preventDefault();
                        imageInputRef.current?.click();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setImageDragging(true);
                    }}
                    onDragLeave={() => setImageDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setImageDragging(false);
                      const dropped = e.dataTransfer.files?.[0];
                      if (dropped) void handleImageFileSelected(dropped);
                    }}
                  >
                    <ImageIcon aria-hidden="true" />
                    <b>
                      {uploadingImage
                        ? "Subiendo imagen…"
                        : "Arrastra una fotografía o selecciónala"}
                    </b>
                    <small>JPEG, PNG o WebP · máximo 8 MB (se optimiza automáticamente)</small>
                    <span className="inv-photo-select-btn">
                      {uploadingImage ? "Subiendo…" : "Seleccionar imagen"}
                    </span>
                  </div>
                )}

                {imageError && (
                  <div className="orders-error" role="alert">
                    {imageError}
                  </div>
                )}

                <details className="inv-url-fallback">
                  <summary>Usar una URL de imagen</summary>
                  <label>
                    URL externa o del bucket (opcional)
                    <input
                      value={imageUrl}
                      disabled={uploadingImage}
                      onChange={(e) => {
                        setImageUrl(e.target.value);
                        setUploadedImagePath(null);
                        setUploadedFileMeta(null);
                      }}
                      placeholder="https://..."
                    />
                    {fieldErrors.imageUrl && (
                      <span className="inv-field-err">{fieldErrors.imageUrl}</span>
                    )}
                  </label>
                </details>
              </fieldset>

              {/* E. Escalas mayoristas */}
              <fieldset className="inv-fieldset">
                <legend>E. Escalas mayoristas (opcional)</legend>
                <div className="inv-tiers-head">
                  <small className="inv-help-text">
                    Precios por volumen ordenados de menor a mayor cantidad (ej. 50, 200, 1000).
                  </small>
                  <button
                    type="button"
                    className="orders-btn orders-btn--secondary inv-add-tier-btn"
                    onClick={() =>
                      setTiers((prev) => [...prev, { minimumQuantity: "", unitPrice: "" }])
                    }
                  >
                    <Plus aria-hidden="true" /> Agregar escala
                  </button>
                </div>

                {fieldErrors.tiers && <span className="inv-field-err">{fieldErrors.tiers}</span>}

                {tiers.length > 0 && (
                  <div className="inv-tiers-list">
                    {tiers.map((tier, idx) => (
                      <div className="inv-tier-row" key={idx}>
                        <label>
                          Cantidad mínima
                          <input
                            type="number"
                            min={1}
                            step="1"
                            value={tier.minimumQuantity}
                            onChange={(e) =>
                              setTiers((prev) =>
                                prev.map((t, i) =>
                                  i === idx ? { ...t, minimumQuantity: e.target.value } : t
                                )
                              )
                            }
                            placeholder="Ej. 50"
                          />
                        </label>
                        <label>
                          Precio unitario (COP)
                          <input
                            type="number"
                            min={1}
                            step="1"
                            value={tier.unitPrice}
                            onChange={(e) =>
                              setTiers((prev) =>
                                prev.map((t, i) =>
                                  i === idx ? { ...t, unitPrice: e.target.value } : t
                                )
                              )
                            }
                            placeholder="Ej. 700"
                          />
                        </label>
                        <button
                          type="button"
                          className="inv-remove-tier-btn"
                          aria-label={`Eliminar escala ${idx + 1}`}
                          onClick={() => setTiers((prev) => prev.filter((_t, i) => i !== idx))}
                        >
                          <Trash2 aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </fieldset>
            </div>

            <footer className="inv-modal-foot">
              <button
                type="button"
                className="orders-btn orders-btn--secondary"
                disabled={saving}
                onClick={() => setFormOpen(false)}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="orders-btn orders-btn--primary"
                disabled={saving || uploadingImage}
              >
                {saving
                  ? "Guardando…"
                  : uploadingImage
                    ? "Esperando imagen…"
                    : editingProduct
                      ? "Guardar cambios"
                      : "Crear producto"}
              </button>
            </footer>
          </form>
        </div>
      )}

      {/* Modal Carga Masiva Excel (.xlsx) */}
      {bulkOpen && canWrite && (
        <div
          className="overlay inv-overlay"
          onMouseDown={() => bulkState !== "importing" && setBulkOpen(false)}
        >
          <section
            className="inv-modal inv-modal--bulk"
            role="dialog"
            aria-modal="true"
            aria-label="Carga masiva de catálogo Excel"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <header className="inv-modal-head">
              <div>
                <span className="kicker">Carga masiva · {BULK_STATE_LABELS[bulkState]}</span>
                <h2>Importar desde Excel (.xlsx)</h2>
              </div>
              <button
                type="button"
                className="orders-close-btn"
                aria-label="Cerrar carga masiva"
                disabled={bulkState === "importing"}
                onClick={() => setBulkOpen(false)}
              >
                <X aria-hidden="true" />
              </button>
            </header>

            <div className="inv-modal-body">
              <div className="inv-bulk-top-bar">
                <a
                  href={TEMPLATE_HREF}
                  download="Plantilla_Carga_Catalogo_ATEM.xlsx"
                  className="inv-template-btn"
                >
                  <Download aria-hidden="true" />
                  <span>Descargar plantilla oficial (.xlsx)</span>
                </a>
                <small className="inv-help-text">
                  Hojas requeridas: <b>Productos</b> y <b>Escalas</b>. Máximo 5.000 filas y 5 MB.
                </small>
              </div>

              <label
                className={`inv-dropzone ${dragging ? "dragging" : ""} ${bulkFile ? "has-file" : ""}`}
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
                  disabled={bulkState === "validating" || bulkState === "importing"}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void validateBulkFile(f);
                    e.target.value = "";
                  }}
                />
                <FileSpreadsheet aria-hidden="true" />
                <b>
                  {bulkFile
                    ? bulkFile.name
                    : "Arrastra Plantilla_Carga_Catalogo_ATEM.xlsx o selecciónalo"}
                </b>
                <small>
                  {bulkState === "validating"
                    ? "Validando encabezados, precios y escalas…"
                    : "Solo archivos .xlsx sin macros"}
                </small>
              </label>

              {bulkError && (
                <div className="orders-error" role="alert">
                  {bulkError}
                </div>
              )}

              {bulkState === "completed" && bulkResult && (
                <div className="orders-notice" role="status">
                  <CheckCircle2 aria-hidden="true" />
                  <span>
                    Importación completada: <b>{bulkResult.totalCount}</b> productos procesados (
                    {bulkResult.createdCount} nuevos, {bulkResult.updatedCount} actualizados) y{" "}
                    <b>{bulkResult.tiersCount}</b> escalas guardadas.
                  </span>
                </div>
              )}

              {bulkPreview && (
                <div className="inv-preview-wrap">
                  <div className="inv-preview-stats">
                    <div>
                      <span>Filas detectadas</span>
                      <b>{bulkPreview.totalRows}</b>
                    </div>
                    <div>
                      <span>Productos válidos</span>
                      <b>{bulkPreview.validProducts}</b>
                    </div>
                    <div>
                      <span>Nuevos</span>
                      <b>{bulkPreview.newCount}</b>
                    </div>
                    <div>
                      <span>Actualizaciones</span>
                      <b>{bulkPreview.updateCount}</b>
                    </div>
                    <div>
                      <span>Escalas válidas</span>
                      <b>{bulkPreview.validTiersCount}</b>
                    </div>
                    <div className={bulkPreview.errorRowsCount > 0 ? "has-errors" : ""}>
                      <span>Filas con errores</span>
                      <b>{bulkPreview.errorRowsCount}</b>
                    </div>
                  </div>

                  {bulkPreview.warnings.length > 0 && (
                    <div className="inv-issues-box inv-issues-box--warn">
                      <h4>
                        <AlertTriangle aria-hidden="true" /> Advertencias (
                        {bulkPreview.warnings.length})
                      </h4>
                      <ul>
                        {bulkPreview.warnings.map((w, idx) => (
                          <li key={idx}>{w.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {bulkPreview.errors.length > 0 && (
                    <div className="inv-issues-box inv-issues-box--err" role="alert">
                      <h4>Errores críticos ({bulkPreview.errors.length}) — Importación bloqueada</h4>
                      <div className="inv-errors-table">
                        {bulkPreview.errors.map((err, idx) => (
                          <div className="inv-error-row" key={idx}>
                            <span className="inv-error-tag">
                              {err.sheet} · Fila {err.row}
                            </span>
                            <span>{err.message}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <footer className="inv-modal-foot">
              <button
                type="button"
                className="orders-btn orders-btn--secondary"
                disabled={bulkState === "importing"}
                onClick={() => setBulkOpen(false)}
              >
                {bulkState === "completed" ? "Cerrar" : "Cancelar"}
              </button>
              {bulkState !== "completed" && (
                <button
                  type="button"
                  className="orders-btn orders-btn--primary"
                  disabled={
                    !bulkPreview?.canImport ||
                    bulkState === "validating" ||
                    bulkState === "importing"
                  }
                  onClick={() => void handleBulkCommit()}
                >
                  {bulkState === "importing"
                    ? "Importando…"
                    : `Confirmar importación (${bulkPreview?.validProducts ?? 0})`}
                </button>
              )}
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
