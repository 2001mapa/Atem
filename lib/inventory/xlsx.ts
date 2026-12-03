import { deflateRawSync, inflateRawSync } from "node:zlib";

export type XlsxCellValue = string | number | boolean | null;
export type XlsxSheetRows = XlsxCellValue[][];
export type XlsxWorkbookData = Record<string, XlsxSheetRows>;

export const MAX_XLSX_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_ZIP_ENTRIES = 100;
const MAX_UNCOMPRESSED_TOTAL = 12 * 1024 * 1024; // 12 MB

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, "").toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function indexToColRef(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function extractZipEntries(buffer: Buffer): Map<string, Buffer> {
  if (buffer.length < 22 || buffer.length > MAX_XLSX_BYTES) {
    throw new Error("INVALID_XLSX_SIZE");
  }
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    throw new Error("INVALID_XLSX_FORMAT");
  }

  // Busca End of Central Directory (EOCD) desde el final del archivo.
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("INVALID_XLSX_FORMAT");
  }

  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (entryCount > MAX_ZIP_ENTRIES || cdOffset >= buffer.length) {
    throw new Error("INVALID_XLSX_FORMAT");
  }

  const entries = new Map<string, Buffer>();
  let pos = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("INVALID_XLSX_FORMAT");
    }
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const uncompressedSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);

    const name = buffer.toString("utf8", pos + 46, pos + 46 + nameLen).replace(/\\/g, "/");
    pos += 46 + nameLen + extraLen + commentLen;

    // Rechaza archivos con macros VBA.
    if (name.toLowerCase().includes("vbaproject")) {
      throw new Error("XLSX_MACROS_NOT_ALLOWED");
    }
    if (name.endsWith("/")) continue;

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_TOTAL) {
      throw new Error("INVALID_XLSX_SIZE");
    }

    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error("INVALID_XLSX_FORMAT");
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error("INVALID_XLSX_FORMAT");
    }

    const rawSlice = buffer.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(rawSlice);
    } else if (method === 8) {
      content = inflateRawSync(rawSlice, { maxOutputLength: MAX_UNCOMPRESSED_TOTAL });
    } else {
      throw new Error("INVALID_XLSX_FORMAT");
    }
    entries.set(name, content);
  }

  return entries;
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const result: string[] = [];
  const siRegex = /<(?:[A-Za-z0-9_]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    const tRegex = /<(?:[A-Za-z0-9_]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?t>/g;
    let combined = "";
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      combined += decodeXmlEntities(tMatch[1]);
    }
    result.push(combined);
  }
  return result;
}

function parseWorksheet(xml: string, sharedStrings: string[]): XlsxSheetRows {
  const rows: XlsxSheetRows = [];
  const rowRegex = /<(?:[A-Za-z0-9_]+:)?row\b([^>]*)>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?row>/g;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    const rowAttrs = rowMatch[1];
    const rowContent = rowMatch[2];
    const rAttr = /\br="(\d+)"/.exec(rowAttrs);
    const rowIndex = rAttr ? Math.max(0, parseInt(rAttr[1], 10) - 1) : rows.length;

    while (rows.length <= rowIndex) {
      rows.push([]);
    }

    const rowArr = rows[rowIndex];
    const cellRegex = /<(?:[A-Za-z0-9_]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?c>)/g;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
      const attrs = cellMatch[1];
      const body = cellMatch[2] ?? "";
      const refMatch = /\br="([A-Za-z]+\d+)"/.exec(attrs);
      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : rowArr.length;
      const cellType = typeMatch ? typeMatch[1] : "";

      while (rowArr.length <= colIdx) {
        rowArr.push(null);
      }

      if (cellType === "inlineStr") {
        const tRegex = /<(?:[A-Za-z0-9_]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?t>/g;
        let text = "";
        let tm: RegExpExecArray | null;
        while ((tm = tRegex.exec(body)) !== null) {
          text += decodeXmlEntities(tm[1]);
        }
        rowArr[colIdx] = text;
      } else {
        // Ignora deliberadamente cualquier etiqueta <f> (fórmulas) y lee solo el valor <v>.
        const vMatch = /<(?:[A-Za-z0-9_]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?v>/.exec(body);
        if (!vMatch) {
          rowArr[colIdx] = null;
          continue;
        }
        const rawVal = decodeXmlEntities(vMatch[1]);
        if (cellType === "s") {
          const ssIdx = parseInt(rawVal, 10);
          rowArr[colIdx] = Number.isInteger(ssIdx) ? (sharedStrings[ssIdx] ?? "") : "";
        } else if (cellType === "b") {
          rowArr[colIdx] = rawVal === "1" || rawVal.toLowerCase() === "true";
        } else if (cellType === "str" || cellType === "e") {
          rowArr[colIdx] = rawVal;
        } else {
          const num = Number(rawVal);
          rowArr[colIdx] = Number.isFinite(num) && rawVal.trim() !== "" ? num : rawVal;
        }
      }
    }
  }

  return rows;
}

/**
 * Lee un archivo .xlsx (OOXML) en memoria sin ejecutar macros ni fórmulas.
 */
export function parseXlsxBuffer(buffer: Buffer): XlsxWorkbookData {
  const entries = extractZipEntries(buffer);
  const workbookXml = entries.get("xl/workbook.xml")?.toString("utf8");
  const relsXml = entries.get("xl/_rels/workbook.xml.rels")?.toString("utf8");
  if (!workbookXml || !relsXml) {
    throw new Error("INVALID_XLSX_FORMAT");
  }

  const sharedStrings = parseSharedStrings(entries.get("xl/sharedStrings.xml")?.toString("utf8"));

  const relMap = new Map<string, string>();
  const relRegex = /<(?:[A-Za-z0-9_]+:)?Relationship\b([^>]*)\/?>/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relRegex.exec(relsXml)) !== null) {
    const attrs = relMatch[1];
    const id = /\bId="([^"]+)"/.exec(attrs)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(attrs)?.[1];
    if (id && target) {
      const normalized = target.replace(/^\/+/, "");
      relMap.set(id, normalized.startsWith("xl/") ? normalized : `xl/${normalized}`);
    }
  }

  const sheets: XlsxWorkbookData = {};
  const sheetRegex = /<(?:[A-Za-z0-9_]+:)?sheet\b([^>]*)\/?>/g;
  let sheetMatch: RegExpExecArray | null;
  while ((sheetMatch = sheetRegex.exec(workbookXml)) !== null) {
    const attrs = sheetMatch[1];
    const name = /\bname="([^"]+)"/.exec(attrs)?.[1];
    const rId = /\b[A-Za-z0-9_]+:id="([^"]+)"/.exec(attrs)?.[1];
    if (!name || !rId) continue;
    const sheetPath = relMap.get(rId);
    if (!sheetPath) continue;
    const sheetXml = entries.get(sheetPath)?.toString("utf8");
    if (!sheetXml) continue;
    sheets[decodeXmlEntities(name)] = parseWorksheet(sheetXml, sharedStrings);
  }

  return sheets;
}

function buildWorksheetXml(rows: XlsxSheetRows): string {
  const rowXmls = rows.map((row, rIdx) => {
    const cells = row
      .map((val, cIdx) => {
        if (val === null || val === undefined || val === "") return "";
        const ref = `${indexToColRef(cIdx)}${rIdx + 1}`;
        if (typeof val === "number" && Number.isFinite(val)) {
          return `<c r="${ref}"><v>${val}</v></c>`;
        }
        if (typeof val === "boolean") {
          return `<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(val))}</t></is></c>`;
      })
      .filter(Boolean)
      .join("");
    return `<row r="${rIdx + 1}">${cells}</row>`;
  });

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowXmls.join("")}</sheetData></worksheet>`;
}

function buildZipBuffer(files: { name: string; content: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const crc = crc32(file.content);
    const compressed = deflateRawSync(file.content);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

export function buildXlsxBuffer(sheets: { name: string; rows: XlsxSheetRows }[]): Buffer {
  const files: { name: string; content: Buffer }[] = [];

  const overrides = sheets
    .map(
      (_s, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join("");

  files.push({
    name: "[Content_Types].xml",
    content: Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        overrides +
        `</Types>`,
      "utf8"
    ),
  });

  files.push({
    name: "_rels/.rels",
    content: Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
      "utf8"
    ),
  });

  const sheetTags = sheets
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
    )
    .join("");

  files.push({
    name: "xl/workbook.xml",
    content: Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${sheetTags}</sheets></workbook>`,
      "utf8"
    ),
  });

  const relTags = sheets
    .map(
      (_s, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join("");

  files.push({
    name: "xl/_rels/workbook.xml.rels",
    content: Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTags}</Relationships>`,
      "utf8"
    ),
  });

  sheets.forEach((sheet, idx) => {
    files.push({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      content: Buffer.from(buildWorksheetXml(sheet.rows), "utf8"),
    });
  });

  return buildZipBuffer(files);
}
