export type CatalogVisibilityInput = {
  channel: "retail" | "wholesale";
  categoryName: string;
  imageUrl: string | null;
  available: number;
};

function canonicalCategory(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("es");
}

export function isBeadCategory(categoryName: string): boolean {
  const category = canonicalCategory(categoryName);
  return category === "balin" || category === "balines";
}

/**
 * Reglas públicas del catálogo:
 * - nunca publicar sin foto o sin existencias;
 * - Balín/Balines es una categoría exclusiva del canal Mayorista.
 */
export function isCatalogProductVisibleForChannel(input: CatalogVisibilityInput): boolean {
  if (input.available <= 0 || !input.imageUrl?.trim()) return false;
  if (input.channel === "retail" && isBeadCategory(input.categoryName)) return false;
  return true;
}
