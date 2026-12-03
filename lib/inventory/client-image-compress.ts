"use client";

export const MAX_DIMENSION = 1800;
export const WEBP_QUALITY = 0.86;

export function computeImageResizeDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number = MAX_DIMENSION
): { scale: number; width: number; height: number } {
  const scale = Math.min(1, maxDimension / Math.max(srcWidth, srcHeight));
  return {
    scale,
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

export function shouldUseCompressedWebp(params: {
  scale: number;
  originalSize: number;
  compressedSize: number;
}): boolean {
  if (params.scale < 1) {
    return true;
  }
  return params.compressedSize < params.originalSize;
}

/**
 * Comprime y redimensiona proporcionalmente una imagen a WebP (máx. 1800x1800, calidad 0.86)
 * en el navegador sin bloquear el hilo principal.
 * Si no se redimensiona y el WebP pesa igual o más que el original, devuelve el original.
 * Si el navegador no soporta conversión a WebP o ocurre un fallo, devuelve el archivo original.
 */
export async function compressImageForUpload(file: File): Promise<File> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return file;
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("IMAGE_DECODE_FAILED"));
        el.src = objectUrl;
      });

      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      if (!srcW || !srcH) return file;

      const { scale, width: targetW, height: targetH } = computeImageResizeDimensions(
        srcW,
        srcH,
        MAX_DIMENSION
      );

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;

      ctx.drawImage(img, 0, 0, targetW, targetH);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((result) => resolve(result), "image/webp", WEBP_QUALITY)
      );

      if (!blob || blob.type !== "image/webp") {
        return file;
      }

      // Si no se redimensionó (scale === 1) y el WebP pesa igual o más, devuelve siempre el original.
      if (
        !shouldUseCompressedWebp({
          scale,
          originalSize: file.size,
          compressedSize: blob.size,
        })
      ) {
        return file;
      }

      const baseName = file.name.replace(/\.[^.]+$/, "") || "producto";
      return new File([blob], `${baseName}.webp`, { type: "image/webp" });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return file;
  }
}
