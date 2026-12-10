/** The text of a Word file (.docx), or null if it isn't one. */
import * as XLSX from "xlsx";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function docxText(file: Buffer): string | null {
  try {
    // A .docx is a zip; SheetJS's container reader opens it.
    const part = XLSX.CFB.find(XLSX.CFB.read(file, { type: "buffer" }), "/word/document.xml");
    if (!part) return null;
    return Buffer.from(part.content as Uint8Array).toString("utf8")
      .replace(/<w:(?:delText|instrText)\b[^>]*>[\s\S]*?<\/w:(?:delText|instrText)>/g, "")
      .replace(/<w:(?:tab)\b[^>]*\/>/g, "\t").replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, h, n) => n ? ENTITIES[n] ?? m : String.fromCodePoint(d ? Number(d) : parseInt(h, 16)))
      .replace(/\n{3,}/g, "\n\n").trim() || null;
  } catch { return null; }
}
