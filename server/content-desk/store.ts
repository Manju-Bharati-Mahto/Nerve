/**
 * What the Content Desk keeps for good:
 *
 *  - cd_documents — a copy of every piece of work at the moment it changed
 *    hands: the raw report when it is submitted, the blog when it goes for
 *    review, when it is reviewed and when it is published. Google Docs are
 *    exported (PDF + text) through the content team's Google account, so the
 *    record survives a doc being edited, unshared or deleted later. Each copy
 *    points at the history step it was taken at.
 *
 *  - cd_archive / cd_archive_imports — Past work: the team's old tracker sheet
 *    imported as a record of work done before the desk. The uploaded file is
 *    kept too.
 *
 * Copies are fetched in the background: right after the hand-off, and again
 * on the shared 5-minute tick for anything still waiting (see
 * runContentDeskJobs in server/index.ts — there is no clock of its own here).
 */
import type { PoolClient } from "pg";
import { pool } from "../db.js";
import {
  archiveDocKind, driveFileOf, entrySummary, type ArchiveCell, type ArchiveEntry, type DocKind, type TabParse,
} from "./archive-rules.js";
import { ContentGoogleError, DriveCopyRefused, fetchDoc } from "./google.js";

export async function bootstrapStore(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_archive_imports (
      id          BIGSERIAL PRIMARY KEY,
      source      TEXT NOT NULL CHECK (source IN ('file','google')),
      name        TEXT NOT NULL DEFAULT '',
      sheet_url   TEXT,
      file_data   BYTEA,
      file_mime   TEXT,
      parsed      JSONB NOT NULL DEFAULT '[]'::jsonb,
      status      TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','imported','undone')),
      tabs        TEXT[] NOT NULL DEFAULT '{}',
      added       INTEGER NOT NULL DEFAULT 0,
      updated     INTEGER NOT NULL DEFAULT 0,
      copies      BOOLEAN NOT NULL DEFAULT FALSE,
      created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      imported_at TIMESTAMPTZ
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_archive (
      id          BIGSERIAL PRIMARY KEY,
      entry_key   TEXT NOT NULL UNIQUE,
      import_id   BIGINT REFERENCES cd_archive_imports(id) ON DELETE SET NULL,
      tab         TEXT NOT NULL,
      row_no      INTEGER NOT NULL,
      topic       TEXT NOT NULL,
      status      TEXT NOT NULL DEFAULT '',
      cells       JSONB NOT NULL DEFAULT '[]'::jsonb,
      raw_url     TEXT,
      live_url    TEXT,
      live_text   TEXT,
      medium_url  TEXT,
      photos_url  TEXT,
      writers     TEXT[] NOT NULL DEFAULT '{}',
      search      TEXT NOT NULL DEFAULT '',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_archive_tab_idx ON cd_archive(tab, row_no)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_documents (
      id                 BIGSERIAL PRIMARY KEY,
      lead_id            TEXT,
      report_id          TEXT,
      blog_id            TEXT,
      archive_id         BIGINT REFERENCES cd_archive(id) ON DELETE CASCADE,
      activity_id        BIGINT,
      kind               TEXT NOT NULL,
      label              TEXT NOT NULL DEFAULT '',
      version            INTEGER NOT NULL DEFAULT 1,
      title              TEXT NOT NULL DEFAULT '',
      source_url         TEXT,
      drive_file_id      TEXT,
      source_mime        TEXT,
      source_modified_at TIMESTAMPTZ,
      mime               TEXT,
      size               BIGINT,
      data               BYTEA,
      text               TEXT,
      status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','stored','failed','link')),
      note               TEXT,
      attempts           INTEGER NOT NULL DEFAULT 0,
      next_try_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      captured_at        TIMESTAMPTZ
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_documents_lead_idx ON cd_documents(lead_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_documents_blog_idx ON cd_documents(blog_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_documents_report_idx ON cd_documents(report_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_documents_archive_idx ON cd_documents(archive_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_documents_pending_idx ON cd_documents(next_try_at) WHERE status = 'pending'`);
}

// ── Copies of work ─────────────────────────────────────────────────────────

export type DocStatus = "pending" | "stored" | "failed" | "link";

export interface StoredDoc {
  id: number;
  lead_id: string | null; report_id: string | null; blog_id: string | null; archive_id: number | null; activity_id: number | null;
  kind: DocKind; label: string; version: number; title: string;
  source_url: string | null; source_mime: string | null; source_modified_at: string | null;
  mime: string | null; size: number | null; has_text: boolean;
  status: DocStatus; note: string | null; attempts: number;
  created_at: string; captured_at: string | null; created_by_name: string | null;
}

/** What to keep at a hand-off. */
export interface DocSpec {
  kind: DocKind;
  title: string;
  label?: string;
  /** A link to copy (Google files are exported; other links are kept as links). */
  url?: string | null;
  /** Text to keep as it is (the reporter's note). */
  text?: string | null;
  /** Copy the PDF the reporter uploaded. */
  reportFile?: boolean;
}

export interface DocContext {
  lead_id: string | null; report_id: string | null; blog_id?: string | null; archive_id?: number | null;
  activity_id?: number | null; created_by: string | null;
}

const DOC_COLUMNS = `d.id, d.lead_id, d.report_id, d.blog_id, d.archive_id, d.activity_id, d.kind, d.label, d.version, d.title,
  d.source_url, d.source_mime, d.source_modified_at, d.mime, d.size, (d.text IS NOT NULL AND d.text <> '') AS has_text,
  d.status, d.note, d.attempts, d.created_at, d.captured_at, u.full_name AS created_by_name`;

type Db = Pick<PoolClient, "query">;

/** Queues copies inside the caller's transaction. Returns how many wait for Google. */
export async function queueDocs(db: Db, ctx: DocContext, specs: DocSpec[]): Promise<number> {
  let pending = 0;
  for (const s of specs) {
    const base = [ctx.lead_id, ctx.report_id, ctx.blog_id ?? null, ctx.archive_id ?? null, ctx.activity_id ?? null, s.kind, s.label ?? "", s.title.slice(0, 300), ctx.created_by];
    const version = `(SELECT COALESCE(MAX(version), 0) + 1 FROM cd_documents
        WHERE kind = $6 AND label = $7 AND report_id IS NOT DISTINCT FROM $2 AND blog_id IS NOT DISTINCT FROM $3 AND archive_id IS NOT DISTINCT FROM $4)`;
    if (s.reportFile) {
      await db.query(
        `INSERT INTO cd_documents (lead_id, report_id, blog_id, archive_id, activity_id, kind, label, title, created_by, version,
                                   mime, size, data, status, captured_at, source_mime)
         SELECT $1, $2, $3, $4, $5, $6, $7, COALESCE(NULLIF(r.file_name, ''), $8), $9, ${version},
                'application/pdf', octet_length(f.data), f.data, 'stored', NOW(), 'application/pdf'
           FROM cd_report_files f JOIN cd_reports r ON r.id = f.report_id WHERE f.report_id = $2`, base);
      continue;
    }
    if (s.url) {
      const drive = driveFileOf(s.url);
      const status: DocStatus = drive && !drive.folder ? "pending" : "link";
      if (status === "pending") pending++;
      await db.query(
        `INSERT INTO cd_documents (lead_id, report_id, blog_id, archive_id, activity_id, kind, label, title, created_by, version,
                                   source_url, drive_file_id, status, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, ${version}, $10, $11, $12, $13)`,
        [...base, s.url, drive && !drive.folder ? drive.id : null, status,
          status === "link" ? (drive?.folder ? "A Drive folder — kept as a link." : "Not a Google Drive file — kept as a link.") : null]);
      continue;
    }
    if (s.text && s.text.trim()) {
      await db.query(
        `INSERT INTO cd_documents (lead_id, report_id, blog_id, archive_id, activity_id, kind, label, title, created_by, version,
                                   mime, size, text, status, captured_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, ${version}, 'text/plain', $10, $11, 'stored', NOW())`,
        [...base, Buffer.byteLength(s.text), s.text]);
    }
  }
  return pending;
}

export async function listDocs(f: { lead_id?: string; blog_id?: string; report_id?: string; archive_id?: number }): Promise<StoredDoc[]> {
  const [col, val] = f.archive_id != null ? ["archive_id", f.archive_id] : f.blog_id ? ["blog_id", f.blog_id] : f.report_id ? ["report_id", f.report_id] : ["lead_id", f.lead_id];
  const { rows } = await pool.query(
    `SELECT ${DOC_COLUMNS} FROM cd_documents d LEFT JOIN users u ON u.id = d.created_by
      WHERE d.${col} = $1 ORDER BY d.created_at, d.id`, [val]);
  return rows.map(normDoc);
}

export async function getDoc(id: number): Promise<StoredDoc | null> {
  const { rows } = await pool.query(`SELECT ${DOC_COLUMNS} FROM cd_documents d LEFT JOIN users u ON u.id = d.created_by WHERE d.id = $1`, [id]);
  return rows[0] ? normDoc(rows[0]) : null;
}

export async function docContent(id: number, what: "file" | "text"): Promise<{ data: Buffer | string; mime: string; title: string } | null> {
  const { rows } = await pool.query(`SELECT title, mime, data, text FROM cd_documents WHERE id = $1`, [id]);
  const r = rows[0];
  if (!r) return null;
  if (what === "file") return r.data ? { data: r.data as Buffer, mime: r.mime ?? "application/octet-stream", title: r.title } : null;
  return r.text ? { data: r.text as string, mime: "text/plain; charset=utf-8", title: r.title } : null;
}

/** Puts a failed copy back in the queue. */
export async function retryDoc(id: number): Promise<void> {
  await pool.query(`UPDATE cd_documents SET status = 'pending', attempts = 0, next_try_at = NOW(), note = NULL
                     WHERE id = $1 AND status = 'failed' AND drive_file_id IS NOT NULL`, [id]);
  captureSoon();
}

function normDoc(r: Record<string, unknown>): StoredDoc {
  return { ...(r as unknown as StoredDoc), id: Number(r.id), size: r.size == null ? null : Number(r.size), archive_id: r.archive_id == null ? null : Number(r.archive_id), activity_id: r.activity_id == null ? null : Number(r.activity_id) };
}

export async function docCounts(where = "TRUE", params: unknown[] = []): Promise<Record<DocStatus, number>> {
  const { rows } = await pool.query(`SELECT status, COUNT(*)::int AS n FROM cd_documents d WHERE ${where} GROUP BY status`, params);
  const out: Record<DocStatus, number> = { pending: 0, stored: 0, failed: 0, link: 0 };
  for (const r of rows) out[r.status as DocStatus] = r.n;
  return out;
}

// ── Fetching the copies ────────────────────────────────────────────────────

const MAX_ATTEMPTS = 6;
let capturing: Promise<{ stored: number; failed: number }> | null = null;

/**
 * Fetches waiting copies from Google. One run at a time. A doc the content
 * team's account would be needed for waits until that account is connected.
 */
export function captureDocuments(limit = 40, copy: typeof fetchDoc = fetchDoc): Promise<{ stored: number; failed: number }> {
  if (capturing) return capturing;
  capturing = runCapture(limit, copy).finally(() => { capturing = null; });
  return capturing;
}

/** The content team's Google account was just connected: everything that was waiting for it can go now. */
export async function wakeCaptures(): Promise<void> {
  await pool.query(`UPDATE cd_documents SET next_try_at = NOW() WHERE status = 'pending' AND drive_file_id IS NOT NULL`);
  captureSoon();
}

/** Right after a hand-off, so the copy is taken while the doc is as it was handed in. */
export function captureSoon(): void {
  setTimeout(() => { captureDocuments(15).catch(e => console.error("Content Desk copies failed:", e)); }, 300).unref?.();
}

async function runCapture(limit: number, copy: typeof fetchDoc): Promise<{ stored: number; failed: number }> {
  let stored = 0; let failed = 0;
  const { rows } = await pool.query(
    `SELECT id, drive_file_id, attempts FROM cd_documents
      WHERE status = 'pending' AND drive_file_id IS NOT NULL AND next_try_at <= NOW()
      ORDER BY (archive_id IS NOT NULL), created_at LIMIT $1`, [limit]);
  for (const d of rows as { id: string; drive_file_id: string; attempts: number }[]) {
    /* Past work often links one doc from several rows: a copy taken in the last
       hour is reused. Never for live work — each hand-off keeps its own copy,
       so a doc edited between review and publishing shows the change. */
    const reused = await pool.query(
      `UPDATE cd_documents t SET status = 'stored', title = CASE WHEN t.title = '' THEN s.title ELSE t.title END,
              mime = s.mime, size = s.size, data = s.data, text = s.text, source_mime = s.source_mime,
              source_modified_at = s.source_modified_at, note = s.note, captured_at = NOW()
         FROM cd_documents s
        WHERE t.id = $1 AND t.archive_id IS NOT NULL AND s.drive_file_id = $2 AND s.id <> t.id AND s.status = 'stored' AND s.captured_at > NOW() - INTERVAL '1 hour'
          AND s.id = (SELECT MAX(id) FROM cd_documents WHERE drive_file_id = $2 AND status = 'stored' AND id <> $1)`,
      [d.id, d.drive_file_id]);
    if (reused.rowCount) { stored++; continue; }
    try {
      const c = await copy(d.drive_file_id);
      const has = c.data || c.text;
      await pool.query(
        `UPDATE cd_documents SET status = $2, title = CASE WHEN title = '' THEN $3 ELSE title END, source_mime = $4, source_modified_at = $5,
                mime = $6, size = $7, data = $8, text = $9, note = $10, captured_at = NOW(), attempts = attempts + 1
          WHERE id = $1`,
        [d.id, has ? "stored" : "link", c.name, c.mimeType, c.modifiedTime, c.dataMime ?? (c.text ? "text/plain" : null),
          c.data?.length ?? (c.text ? Buffer.byteLength(c.text) : null), c.data, c.text, c.note]);
      stored++;
    } catch (e) {
      if (e instanceof ContentGoogleError) { // not connected, and not shared by link: it waits, without using up its tries
        await pool.query(`UPDATE cd_documents SET next_try_at = NOW() + INTERVAL '30 minutes', note = $2 WHERE id = $1`,
          [d.id, "Waiting for access: share the doc as “Anyone with the link can view”, or connect the content team's Google account."]);
        continue;
      }
      const permanent = e instanceof DriveCopyRefused || d.attempts + 1 >= MAX_ATTEMPTS;
      await pool.query(
        `UPDATE cd_documents SET attempts = attempts + 1, note = $2,
                status = CASE WHEN $3 THEN 'failed' ELSE status END,
                next_try_at = NOW() + ($4 || ' minutes')::interval
          WHERE id = $1`,
        [d.id, (e as Error).message.slice(0, 400), permanent, String(5 * 2 ** d.attempts)]);
      if (permanent) failed++;
    }
  }
  return { stored, failed };
}

// ── Past work ──────────────────────────────────────────────────────────────

export interface ArchiveImport {
  id: number; source: "file" | "google"; name: string; sheet_url: string | null; status: "preview" | "imported" | "undone";
  tabs: string[]; added: number; updated: number; copies: boolean; created_at: string; imported_at: string | null;
  created_by_name: string | null; has_file: boolean; entries?: number;
}

const IMPORT_COLUMNS = `i.id, i.source, i.name, i.sheet_url, i.status, i.tabs, i.added, i.updated, i.copies, i.created_at, i.imported_at,
  u.full_name AS created_by_name, (i.file_data IS NOT NULL) AS has_file`;

export async function createImport(a: { source: "file" | "google"; name: string; sheet_url?: string | null; file?: Buffer | null; mime?: string | null; parsed: TabParse[]; by: string }): Promise<number> {
  // Previews nobody imported are not worth keeping.
  await pool.query(`DELETE FROM cd_archive_imports WHERE status = 'preview' AND created_at < NOW() - INTERVAL '1 day'`);
  const { rows } = await pool.query(
    `INSERT INTO cd_archive_imports (source, name, sheet_url, file_data, file_mime, parsed, created_by)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) RETURNING id`,
    [a.source, a.name.slice(0, 300), a.sheet_url ?? null, a.file ?? null, a.mime ?? null, JSON.stringify(a.parsed), a.by]);
  return Number(rows[0].id);
}

export async function getImport(id: number): Promise<(ArchiveImport & { parsed: TabParse[] }) | null> {
  const { rows } = await pool.query(
    `SELECT ${IMPORT_COLUMNS}, i.parsed FROM cd_archive_imports i LEFT JOIN users u ON u.id = i.created_by WHERE i.id = $1`, [id]);
  return rows[0] ? { ...rows[0], id: Number(rows[0].id) } : null;
}

export async function listImports(): Promise<ArchiveImport[]> {
  const { rows } = await pool.query(
    `SELECT ${IMPORT_COLUMNS}, (SELECT COUNT(*)::int FROM cd_archive a WHERE a.import_id = i.id) AS entries
       FROM cd_archive_imports i LEFT JOIN users u ON u.id = i.created_by
      WHERE i.status <> 'preview' ORDER BY i.created_at DESC LIMIT 50`);
  return rows.map(r => ({ ...r, id: Number(r.id) }));
}

export async function importFile(id: number): Promise<{ data: Buffer; mime: string; name: string } | null> {
  const { rows } = await pool.query(`SELECT name, file_data, file_mime FROM cd_archive_imports WHERE id = $1`, [id]);
  return rows[0]?.file_data ? { data: rows[0].file_data, mime: rows[0].file_mime ?? "application/octet-stream", name: rows[0].name } : null;
}

const searchText = (e: ArchiveEntry) =>
  [e.topic, e.status, e.tab, ...e.cells.flatMap(c => [c.text, c.by ?? ""])].join(" \u0001 ").toLowerCase().slice(0, 20000);

/** Writes the chosen tabs of a preview. Re-importing the same sheet updates entries instead of adding them twice. */
export async function commitImport(id: number, tabs: string[], copies: boolean, by: string): Promise<{ added: number; updated: number; queued: number }> {
  const imp = await getImport(id);
  if (!imp || imp.status !== "preview") throw new Error("That preview has expired. Upload the sheet again.");
  const chosen = imp.parsed.filter(t => tabs.includes(t.tab));
  const client = await pool.connect();
  let added = 0; let updated = 0; let queued = 0;
  try {
    await client.query("BEGIN");
    for (const t of chosen) {
      for (const e of t.entries) {
        const s = entrySummary(e);
        const { rows } = await client.query(
          `INSERT INTO cd_archive (entry_key, import_id, tab, row_no, topic, status, cells, raw_url, live_url, live_text, medium_url, photos_url, writers, search)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14)
           ON CONFLICT (entry_key) DO UPDATE SET import_id = EXCLUDED.import_id, row_no = EXCLUDED.row_no, topic = EXCLUDED.topic,
             status = EXCLUDED.status, cells = EXCLUDED.cells, raw_url = EXCLUDED.raw_url, live_url = EXCLUDED.live_url,
             live_text = EXCLUDED.live_text, medium_url = EXCLUDED.medium_url, photos_url = EXCLUDED.photos_url,
             writers = EXCLUDED.writers, search = EXCLUDED.search, updated_at = NOW()
           RETURNING id, (xmax = 0) AS inserted`,
          [e.key, id, e.tab, e.row, e.topic.slice(0, 1000), e.status, JSON.stringify(e.cells), s.raw_url, s.live_url, s.live_text, s.medium_url, s.photos_url, s.writers, searchText(e)]);
        if (rows[0].inserted) added++; else updated++;
        if (copies) queued += await queueArchiveCopies(client, Number(rows[0].id), e.cells, by);
      }
    }
    await client.query(
      `UPDATE cd_archive_imports SET status = 'imported', tabs = $2, added = $3, updated = $4, copies = $5, imported_at = NOW(), parsed = '[]'::jsonb WHERE id = $1`,
      [id, chosen.map(t => t.tab), added, updated, copies]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  if (queued) captureSoon();
  return { added, updated, queued };
}

/** Queues a copy of each Google file an entry links to, once per file. */
async function queueArchiveCopies(db: Db, archiveId: number, cells: ArchiveCell[], by: string): Promise<number> {
  let n = 0;
  const seen = new Set<string>();
  for (const c of cells) {
    const drive = driveFileOf(c.url);
    if (!drive || drive.folder || seen.has(drive.id)) continue;
    seen.add(drive.id);
    const { rowCount } = await db.query(
      `INSERT INTO cd_documents (archive_id, kind, label, title, source_url, drive_file_id, status, created_by)
       SELECT $1, $2, $3, $4, $5, $6, 'pending', $7
        WHERE NOT EXISTS (SELECT 1 FROM cd_documents WHERE archive_id = $1 AND drive_file_id = $6)`,
      [archiveId, archiveDocKind(c.role), c.by ? `${c.label}` : c.label, c.text.slice(0, 300), c.url, drive.id, by]);
    n += rowCount ?? 0;
  }
  return n;
}

/** Copies for every entry that does not have them yet (for imports made without copies). */
export async function queueAllArchiveCopies(by: string): Promise<number> {
  const { rows } = await pool.query(`SELECT id, cells FROM cd_archive`);
  let n = 0;
  for (const r of rows) n += await queueArchiveCopies(pool, Number(r.id), r.cells as ArchiveCell[], by);
  if (n) captureSoon();
  return n;
}

/** Undoes an import: the entries it last wrote, and their copies, go. */
export async function undoImport(id: number): Promise<number> {
  const { rowCount } = await pool.query(`DELETE FROM cd_archive WHERE import_id = $1`, [id]);
  await pool.query(`UPDATE cd_archive_imports SET status = 'undone' WHERE id = $1`, [id]);
  return rowCount ?? 0;
}

export interface ArchiveRow {
  id: number; tab: string; row_no: number; topic: string; status: string; cells: ArchiveCell[];
  raw_url: string | null; live_url: string | null; live_text: string | null; medium_url: string | null; photos_url: string | null;
  writers: string[]; import_id: number | null; updated_at: string;
  copies: Record<DocStatus, number>;
}

export async function listArchive(f: { q?: string; tab?: string; writer?: string; live?: "yes" | "no"; page: number; per: number }): Promise<{ rows: ArchiveRow[]; total: number; tabs: { tab: string; n: number }[]; writers: string[] }> {
  const where: string[] = []; const params: unknown[] = [];
  if (f.q?.trim()) {
    for (const word of f.q.trim().toLowerCase().split(/\s+/).slice(0, 6)) { params.push(`%${word.replace(/[%_\\]/g, m => "\\" + m)}%`); where.push(`a.search LIKE $${params.length}`); }
  }
  if (f.tab) { params.push(f.tab); where.push(`a.tab = $${params.length}`); }
  if (f.writer) { params.push(f.writer); where.push(`$${params.length} = ANY(a.writers)`); }
  if (f.live === "yes") where.push(`a.live_url IS NOT NULL`);
  if (f.live === "no") where.push(`a.live_url IS NULL`);
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (await pool.query(`SELECT COUNT(*)::int AS n FROM cd_archive a ${w}`, params)).rows[0].n as number;
  const { rows } = await pool.query(
    `SELECT a.id, a.tab, a.row_no, a.topic, a.status, a.cells, a.raw_url, a.live_url, a.live_text, a.medium_url, a.photos_url,
            a.writers, a.import_id, a.updated_at,
            COALESCE((SELECT jsonb_object_agg(status, n) FROM (SELECT status, COUNT(*)::int AS n FROM cd_documents d WHERE d.archive_id = a.id GROUP BY status) s), '{}'::jsonb) AS copies
       FROM cd_archive a ${w}
      ORDER BY a.tab, a.row_no LIMIT ${f.per} OFFSET ${(f.page - 1) * f.per}`, params);
  const tabs = (await pool.query(`SELECT tab, COUNT(*)::int AS n FROM cd_archive GROUP BY tab ORDER BY MIN(id)`)).rows;
  const writers = (await pool.query(`SELECT DISTINCT unnest(writers) AS w FROM cd_archive ORDER BY 1`)).rows.map(r => r.w as string);
  return {
    rows: rows.map(r => ({ ...r, id: Number(r.id), import_id: r.import_id == null ? null : Number(r.import_id), copies: { pending: 0, stored: 0, failed: 0, link: 0, ...r.copies } })),
    total, tabs, writers,
  };
}

export async function getArchive(id: number): Promise<ArchiveRow | null> {
  const { rows } = await pool.query(`SELECT * FROM cd_archive WHERE id = $1`, [id]);
  if (!rows[0]) return null;
  const r = rows[0];
  return { ...r, id: Number(r.id), import_id: r.import_id == null ? null : Number(r.import_id), copies: await docCounts(`d.archive_id = $1`, [id]) };
}
