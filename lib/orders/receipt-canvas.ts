"use client";

import {
  buildReceiptFileName,
  formatCopAmount,
  type OrderReceiptData,
} from "@/lib/orders/receipt";

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    lines.length = maxLines;
  }
  const lastIdx = lines.length - 1;
  if (lastIdx >= 0 && ctx.measureText(lines[lastIdx]).width > maxWidth) {
    let trimmed = lines[lastIdx];
    while (trimmed.length > 3 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    lines[lastIdx] = `${trimmed}…`;
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function formatReceiptDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Intl.DateTimeFormat("es-CO", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ms));
}

export async function generateReceiptPngBlob(receipt: OrderReceiptData): Promise<Blob> {
  const width = 1080;
  const baseHeight = 1350;
  const extraItemHeight = Math.max(0, receipt.items.length - 4) * 78;
  const extraPaymentHeight = Math.max(0, receipt.paymentMethods.length - 2) * 54;
  const height = Math.max(baseHeight, 1260 + extraItemHeight + extraPaymentHeight);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("CANVAS_NOT_SUPPORTED");
  }

  // Ivory background
  ctx.fillStyle = "#f7f4ee";
  ctx.fillRect(0, 0, width, height);

  // Inner card
  const padX = 56;
  const padY = 52;
  const cardW = width - padX * 2;
  const cardH = height - padY * 2;

  ctx.save();
  drawRoundedRect(ctx, padX, padY, cardW, cardH, 28);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#e4dccd";
  ctx.stroke();
  ctx.restore();

  // Top gold accent strip clipped to card top
  ctx.save();
  drawRoundedRect(ctx, padX, padY, cardW, cardH, 28);
  ctx.clip();
  ctx.fillStyle = "#b8933b";
  ctx.fillRect(padX, padY, cardW, 10);
  ctx.restore();

  const innerX = padX + 54;
  const innerRight = padX + cardW - 54;
  const innerW = innerRight - innerX;
  let y = padY + 64;

  // Emblem + brand
  const emblem = await loadImage("/brand/atem-emblem-transparent.png");
  if (emblem) {
    const logoSize = 68;
    ctx.drawImage(emblem, innerX, y - 8, logoSize, logoSize);
  }

  const brandX = emblem ? innerX + 86 : innerX;
  ctx.fillStyle = "#926f20";
  ctx.font = "600 20px Georgia, serif";
  ctx.fillText("ATEM ORO LAMINADO", brandX, y + 18);

  ctx.fillStyle = "#151411";
  ctx.font = "600 34px Georgia, serif";
  ctx.fillText("Comprobante de pago", brandX, y + 54);

  // Status badge (top right)
  ctx.font = "600 20px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  const badgeText = receipt.statusLabel.toUpperCase();
  const badgeW = Math.max(130, ctx.measureText(badgeText).width + 36);
  const badgeH = 42;
  const badgeX = innerRight - badgeW;
  const badgeY = y + 8;
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 21);
  ctx.fillStyle = "#e4f1ea";
  ctx.fill();
  ctx.fillStyle = "#1a5938";
  ctx.textAlign = "center";
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + 28);
  ctx.textAlign = "left";

  y += 102;

  // Divider
  ctx.strokeStyle = "#ebe5d9";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, y);
  ctx.lineTo(innerRight, y);
  ctx.stroke();

  y += 38;

  // Metadata grid (2 columns)
  const colMid = innerX + innerW / 2 + 10;

  const drawMeta = (x: number, rowY: number, label: string, value: string) => {
    ctx.fillStyle = "#7a7368";
    ctx.font = "500 18px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillText(label.toUpperCase(), x, rowY);
    ctx.fillStyle = "#151411";
    ctx.font = "600 24px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillText(value, x, rowY + 32);
  };

  drawMeta(innerX, y, "Pedido", `#${receipt.orderNumber}`);
  drawMeta(colMid, y, "Fecha y hora", formatReceiptDate(receipt.issuedAt));
  y += 82;

  const safeClientLines = wrapLines(ctx, receipt.customerName, innerW / 2 - 24, 1);
  drawMeta(innerX, y, "Cliente", safeClientLines[0] ?? receipt.customerName);
  drawMeta(colMid, y, "Canal", receipt.channelLabel);
  y += 84;

  // Products header
  ctx.fillStyle = "#f7f4ee";
  drawRoundedRect(ctx, innerX, y, innerW, 46, 10);
  ctx.fill();
  ctx.fillStyle = "#6c655a";
  ctx.font = "600 17px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  ctx.fillText("PRODUCTOS", innerX + 18, y + 29);
  ctx.textAlign = "right";
  ctx.fillText("TOTAL", innerRight - 18, y + 29);
  ctx.textAlign = "left";

  y += 72;

  // Line items
  for (const item of receipt.items) {
    ctx.fillStyle = "#151411";
    ctx.font = "600 22px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    const nameLines = wrapLines(ctx, item.name, innerW - 210, 2);
    for (let i = 0; i < nameLines.length; i++) {
      ctx.fillText(nameLines[i], innerX + 4, y + i * 28);
    }

    ctx.textAlign = "right";
    ctx.fillStyle = "#151411";
    ctx.font = "600 22px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillText(formatCopAmount(item.lineTotal), innerRight - 4, y);
    ctx.textAlign = "left";

    const subY = y + (nameLines.length - 1) * 28 + 26;
    ctx.fillStyle = "#7a7368";
    ctx.font = "400 18px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillText(
      `${item.quantity} und. × ${formatCopAmount(item.unitPrice)}`,
      innerX + 4,
      subY
    );

    y = subY + 26;
    ctx.strokeStyle = "#f0ebe1";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(innerX, y);
    ctx.lineTo(innerRight, y);
    ctx.stroke();
    y += 28;
  }

  // Totals block
  y += 6;
  const drawSummaryRow = (label: string, value: string, options?: { bold?: boolean; accent?: string }) => {
    ctx.fillStyle = options?.bold ? "#151411" : "#5f594f";
    ctx.font = `${options?.bold ? "700 24px" : "500 21px"} -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
    ctx.fillText(label, innerX + 4, y);

    ctx.textAlign = "right";
    ctx.fillStyle = options?.accent ?? "#151411";
    ctx.font = `${options?.bold ? "700 26px" : "600 21px"} -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
    ctx.fillText(value, innerRight - 4, y);
    ctx.textAlign = "left";
    y += options?.bold ? 42 : 34;
  };

  drawSummaryRow("Subtotal", formatCopAmount(receipt.subtotal));
  if (receipt.discount > 0) {
    drawSummaryRow("Descuento", `-${formatCopAmount(receipt.discount)}`, { accent: "#1a5938" });
  }
  drawSummaryRow("Envío", receipt.shipping > 0 ? formatCopAmount(receipt.shipping) : "Gratis");

  y += 4;
  ctx.strokeStyle = "#d9cfbe";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, y - 14);
  ctx.lineTo(innerRight, y - 14);
  ctx.stroke();

  drawSummaryRow("Total", formatCopAmount(receipt.total), { bold: true });
  drawSummaryRow("Total pagado", formatCopAmount(receipt.paidTotal), { accent: "#1a5938" });
  drawSummaryRow("Saldo", formatCopAmount(0), { accent: "#1a5938" });

  // Payment methods box
  y += 12;
  const methodsBoxH = 56 + receipt.paymentMethods.length * 46;
  drawRoundedRect(ctx, innerX, y, innerW, methodsBoxH, 14);
  ctx.fillStyle = "#faf8f4";
  ctx.fill();
  ctx.strokeStyle = "#e8e0d2";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  let pmY = y + 34;
  ctx.fillStyle = "#926f20";
  ctx.font = "600 17px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  ctx.fillText("MÉTODOS DE PAGO", innerX + 20, pmY);
  pmY += 36;

  for (const pm of receipt.paymentMethods) {
    ctx.fillStyle = "#151411";
    ctx.font = "600 20px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    const leftText = pm.reference ? `${pm.accountName} · Ref. ${pm.reference}` : pm.accountName;
    const clippedLeft = wrapLines(ctx, leftText, innerW - 220, 1)[0] ?? leftText;
    ctx.fillText(clippedLeft, innerX + 20, pmY);

    ctx.textAlign = "right";
    ctx.fillStyle = "#151411";
    ctx.font = "600 20px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillText(formatCopAmount(pm.amount), innerRight - 20, pmY);
    ctx.textAlign = "left";
    pmY += 42;
  }

  // Footer anchored near bottom of card
  const footerY = Math.max(y + methodsBoxH + 56, padY + cardH - 138);

  ctx.fillStyle = "#151411";
  ctx.font = "600 23px Georgia, serif";
  ctx.textAlign = "center";
  ctx.fillText(receipt.closingNote, width / 2, footerY);

  ctx.fillStyle = "#926f20";
  ctx.font = "600 18px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  ctx.fillText(`Código: ${receipt.verificationCode}`, width / 2, footerY + 34);

  ctx.fillStyle = "#7a7368";
  ctx.font = "400 16px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  ctx.fillText(receipt.footerNote, width / 2, footerY + 66);
  ctx.textAlign = "left";

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("PNG_EXPORT_FAILED"));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadReceiptPng(receipt: OrderReceiptData): Promise<string> {
  const blob = await generateReceiptPngBlob(receipt);
  const fileName = buildReceiptFileName(receipt.orderNumber);
  triggerBlobDownload(blob, fileName);
  return fileName;
}

export async function shareOrDownloadReceipt(
  receipt: OrderReceiptData,
  message: string
): Promise<{ mode: "shared" | "downloaded" | "cancelled"; fileName: string }> {
  const blob = await generateReceiptPngBlob(receipt);
  const fileName = buildReceiptFileName(receipt.orderNumber);

  if (typeof navigator !== "undefined" && typeof File !== "undefined") {
    const file = new File([blob], fileName, { type: "image/png" });
    const canShareFiles =
      typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });

    if (canShareFiles && typeof navigator.share === "function") {
      try {
        await navigator.share({
          files: [file],
          title: `Comprobante Pedido #${receipt.orderNumber}`,
          text: message,
        });
        return { mode: "shared", fileName };
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return { mode: "cancelled", fileName };
        }
      }
    }
  }

  triggerBlobDownload(blob, fileName);
  return { mode: "downloaded", fileName };
}
