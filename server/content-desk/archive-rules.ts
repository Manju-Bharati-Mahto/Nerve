/**
 * Past work — reading the team's old tracker sheet (the PU Internal Content
 * Tracker) into Nerve as a record of work done before the desk existed.
 *
 * Pure: the routes hand in a grid of cells (from an uploaded .xlsx/.csv or
 * straight from Google Sheets), this works out what each column means and
 * groups the rows into one entry per topic.
 *
 * The sheet was kept by hand, so nothing is assumed about its shape:
 *  - each tab finds its own header row (the Homepage tab has it on row 1, the
 *    "LS" tab on row 2, some tabs have none);
 *  - a row with a blank topic continues the topic above it (a second blog, a
 *    second live link);
 *  - links sit behind the cell text (hyperlinks and smart chips), so a cell is
 *    its text plus every link in it.
 */
import { createHash } from "node:crypto";
import * as XLSX from "xlsx";

export interface GridCell { text: string; links: string[] }
export type GridRow = GridCell[];

export const ARCHIVE_ROLES = ["topic", "raw", "draft", "photos", "live", "status", "medium", "other"] as const;
export type ArchiveRole = (typeof ARCHIVE_ROLES)[number];

export interface ArchiveColumn { index: number; header: string; role: ArchiveRole; by: string | null }

/** One filled cell of an entry: what it was, which column it came from, and its link. */
export interface ArchiveCell { role: ArchiveRole; label: string; text: string; url: string | null; by: string | null; row: number }

export interface ArchiveEntry {
  key: string;
  tab: string;
  row: number;
  topic: string;
  status: string;
  cells: ArchiveCell[];
  /** How many sheet rows the entry spans (the topic row and its continuations). */
  rows: number;
}

export interface TabParse {
  tab: string;
  header_row: number | null;
  columns: ArchiveColumn[];
  entries: ArchiveEntry[];
  /** Rows with only a title and nothing else (section labels such as "Tour List Master_2025-26"). */
  skipped: number;
}

export const MAX_ARCHIVE_ROWS = 6000;

/** Cells the team filled with a dash or "NA" to mean "nothing here". */
const PLACEHOLDER = /^(?:[-–—._/]+|n\/?a|nil|none|tbd)$/i;
const URL_RE = /https?:\/\/[^\s"'<>]+/gi;
const clean = (s: unknown) => String(s ?? "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").trim();
const colName = (i: number) => {
  let s = ""; let n = i + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
};

/** A link in the text itself, for cells that hold a bare URL. */
export function linksInText(text: string): string[] {
  return [...String(text ?? "").matchAll(URL_RE)].map(m => m[0].replace(/[),.;]+$/, ""));
}

/** What a header means. Order matters: "Blog Live link" is the live link, not a draft. */
export function roleOfHeader(header: string): { role: ArchiveRole; by: string | null } {
  const h = clean(header).toLowerCase();
  if (!h) return { role: "other", by: null };
  if (/\blive\b|published|website link/.test(h)) return { role: "live", by: null };
  if (/\bmedium\b/.test(h)) return { role: "medium", by: null };
  if (/\b(photos?|images?|pictures?|gallery)\b/.test(h)) return { role: "photos", by: null };
  if (/\bstatus\b/.test(h)) return { role: "status", by: null };
  const by = clean(header).match(/(?:prepared|written|drafted)\s+by\s+(.+)$/i);
  if (by) return { role: "draft", by: by[1].trim() };
  if (/\b(writer|articles?|drafts?|blogs?)\b/.test(h)) return { role: "draft", by: null };
  if (/\b(raw|information|info|reports?|shared by client|source|notes?)\b/.test(h)) return { role: "raw", by: null };
  if (/\b(topic|content name|title|events?)\b|^name$/.test(h)) return { role: "topic", by: null };
  return { role: "other", by: null };
}

/** Scores a row as a header: short cells that name a known column. */
function headerScore(row: GridRow): number {
  let score = 0;
  for (const c of row) {
    const t = clean(c.text);
    if (!t || t.length > 40 || c.links.length) continue;
    if (roleOfHeader(t).role !== "other") score++;
  }
  return score;
}

/** Finds the header among the first rows; a tab without one reads by position. */
export function findHeader(rows: GridRow[]): number | null {
  let best: number | null = null; let bestScore = 1;
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    const s = headerScore(rows[i] ?? []);
    if (s > bestScore) { best = i; bestScore = s; }
  }
  return best;
}

export function columnsOf(rows: GridRow[], headerRow: number | null): ArchiveColumn[] {
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const head = headerRow === null ? [] : rows[headerRow] ?? [];
  const cols: ArchiveColumn[] = [];
  let topicTaken = false;
  for (let i = 0; i < width; i++) {
    const header = clean(head[i]?.text);
    const found = headerRow === null ? { role: "other" as ArchiveRole, by: null } : roleOfHeader(header);
    const by = found.by;
    let role = found.role;
    if (role === "topic") { if (topicTaken) role = "other"; topicTaken = true; }
    cols.push({ index: i, header: header || `Column ${colName(i)}`, role, by });
  }
  // No column says "topic": the first column with text is the topic.
  if (!topicTaken && cols.length) {
    const first = cols.find(c => rows.some((r, ri) => ri !== headerRow && clean(r[c.index]?.text))) ?? cols[0];
    first.role = "topic";
  }
  return cols;
}

const normTopic = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();

/** A stable key: the tab, the topic and which time the topic appears — so a re-import updates instead of duplicating. */
export function entryKey(tab: string, topic: string, nth: number): string {
  return createHash("sha1").update(`${tab.trim().toLowerCase()}\u0000${normTopic(topic)}\u0000${nth}`).digest("hex").slice(0, 32);
}

export function parseTab(tab: string, rows: GridRow[]): TabParse {
  const capped = rows.slice(0, MAX_ARCHIVE_ROWS);
  const headerRow = findHeader(capped);
  const columns = columnsOf(capped, headerRow);
  const topicCol = columns.find(c => c.role === "topic")!;
  const entries: ArchiveEntry[] = [];
  const seen = new Map<string, number>();
  let current: ArchiveEntry | null = null;
  let skipped = 0;

  const finish = () => {
    if (!current) return;
    if (current.cells.length) entries.push(current); else skipped++;
    current = null;
  };

  for (let i = (headerRow ?? -1) + 1; i < capped.length; i++) {
    const row = capped[i] ?? [];
    const filled = row.some(c => clean(c?.text) || c?.links?.length);
    if (!filled) continue;
    const topicCell = topicCol ? row[topicCol.index] : undefined;
    const topic = clean(topicCell?.text);

    let titleCol = topicCol.index;
    if (topic || !current) {
      finish();
      if (!topic) titleCol = row.findIndex(c => clean(c?.text));
      const title = topic || clean(row[titleCol]?.text) || "(untitled)";
      const n = (seen.get(normTopic(title)) ?? 0) + 1;
      seen.set(normTopic(title), n);
      current = { key: entryKey(tab, title, n), tab, row: i + 1, topic: title.replace(/\s+/g, " "), status: "", cells: [], rows: 0 };
      for (const url of topicCell?.links ?? []) {
        current.cells.push({ role: "other", label: "Topic link", text: title, url, by: null, row: i + 1 });
      }
    }
    current!.rows++;
    for (const col of columns) {
      if (col === topicCol || (current!.rows === 1 && col.index === titleCol)) continue;
      const cell = row[col.index];
      const text = clean(cell?.text);
      const links = [...new Set([...(cell?.links ?? []), ...linksInText(text)])];
      if (!links.length && (!text || PLACEHOLDER.test(text))) continue;
      if (col.role === "status" && text && !current!.status) current!.status = text.slice(0, 300);
      if (!links.length) { current!.cells.push({ role: col.role, label: col.header, text, url: null, by: col.by, row: i + 1 }); continue; }
      for (const url of links) current!.cells.push({ role: col.role, label: col.header, text: text || url, url, by: col.by, row: i + 1 });
    }
  }
  finish();
  return { tab, header_row: headerRow === null ? null : headerRow + 1, columns, entries, skipped };
}

/** The handful of fields the list shows, taken from an entry's cells. */
export function entrySummary(e: Pick<ArchiveEntry, "cells">): {
  raw_url: string | null; live_url: string | null; live_text: string | null; medium_url: string | null; photos_url: string | null; writers: string[];
} {
  const first = (role: ArchiveRole) => e.cells.find(c => c.role === role && c.url) ?? null;
  const live = first("live");
  const writers = [...new Set(e.cells.filter(c => c.role === "draft" && c.by).map(c => c.by!))];
  return {
    raw_url: first("raw")?.url ?? null,
    live_url: live?.url ?? null,
    live_text: live?.text ?? e.cells.find(c => c.role === "live")?.text ?? null,
    medium_url: first("medium")?.url ?? null,
    photos_url: first("photos")?.url ?? null,
    writers,
  };
}

// ── Reading an uploaded file ───────────────────────────────────────────────

const HYPERLINK_FORMULA = /^HYPERLINK\(\s*"([^"]+)"/i;

/**
 * An uploaded .xlsx/.xls/.ods/.csv as tabs of cells with their links. In an
 * .xlsx downloaded from Google Sheets a link sits on the cell (or in a
 * HYPERLINK formula); a .csv keeps only bare URLs written in the text.
 */
export function workbookGrid(buf: Buffer, fileName: string): { title: string; tabs: { title: string; rows: GridRow[] }[] } {
  const wb = XLSX.read(buf, { type: "buffer", cellFormula: true, cellHTML: false, dense: false });
  const csv = /\.csv$/i.test(fileName);
  return {
    title: fileName.replace(/\.[a-z0-9]+$/i, ""),
    tabs: wb.SheetNames.map(name => {
      const ws = wb.Sheets[name];
      const rows: GridRow[] = [];
      if (ws?.["!ref"]) {
        const range = XLSX.utils.decode_range(ws["!ref"]);
        const last = Math.min(range.e.r, range.s.r + MAX_ARCHIVE_ROWS);
        for (let r = range.s.r; r <= last; r++) {
          const row: GridRow = [];
          for (let c = range.s.c; c <= Math.min(range.e.c, 60); c++) {
            const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
            const text = cell ? String(cell.w ?? cell.v ?? "") : "";
            const links = [cell?.l?.Target, cell?.f?.match(HYPERLINK_FORMULA)?.[1]]
              .filter((u): u is string => !!u && /^https?:/i.test(u));
            row[c - range.s.c] = { text, links: [...new Set(links)] };
          }
          rows.push(row);
        }
      }
      return { title: csv ? fileName.replace(/\.csv$/i, "") : name, rows };
    }),
  };
}

// ── Links to Google files ──────────────────────────────────────────────────

/** The Drive id behind a Docs/Sheets/Slides/Drive link, and whether it is a folder. */
export function driveFileOf(url: string | null | undefined): { id: string; folder: boolean } | null {
  const s = String(url ?? "");
  if (!/^https?:\/\/(docs|drive)\.google\.com\//i.test(s)) return null;
  const folder = s.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (folder) return { id: folder[1], folder: true };
  const path = s.match(/\/d\/(?:e\/)?([A-Za-z0-9_-]{20,})/);
  if (path && !/\/d\/e\//.test(s)) return { id: path[1], folder: false };
  const q = s.match(/[?&]id=([A-Za-z0-9_-]{20,})/);
  if (q) return { id: q[1], folder: false };
  return null;
}

/** What kind of copy an archive cell becomes. */
export function archiveDocKind(role: ArchiveRole): DocKind {
  return role === "raw" ? "raw_report" : role === "draft" ? "blog_draft" : role === "live" ? "blog_final" : "other";
}

// ── Copies kept in Nerve ───────────────────────────────────────────────────

export const DOC_KINDS = ["raw_report", "report_note", "blog_draft", "blog_reviewed", "blog_final", "other"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_KIND_LABEL: Record<DocKind, string> = {
  raw_report: "Raw report",
  report_note: "Reporter's note",
  blog_draft: "Blog draft",
  blog_reviewed: "Reviewed blog",
  blog_final: "Published blog",
  other: "Linked file",
};

/** Google says how big an export may be; past this a copy is kept as a link only. */
export const MAX_COPY_BYTES = 25 * 1024 * 1024;
export const MAX_COPY_TEXT = 2 * 1024 * 1024;

/** What to ask Google for, by the file's own type. */
export function exportPlan(mimeType: string): { pdf: string | null; text: string | null; download: boolean } {
  switch (mimeType) {
    case "application/vnd.google-apps.document": return { pdf: "application/pdf", text: "text/plain", download: false };
    case "application/vnd.google-apps.spreadsheet": return { pdf: "application/pdf", text: "text/csv", download: false };
    case "application/vnd.google-apps.presentation": return { pdf: "application/pdf", text: "text/plain", download: false };
    case "application/vnd.google-apps.drawing": return { pdf: "application/pdf", text: null, download: false };
    default:
      if (mimeType.startsWith("application/vnd.google-apps.")) return { pdf: null, text: null, download: false };
      return { pdf: null, text: mimeType.startsWith("text/") ? mimeType : null, download: true };
  }
}
