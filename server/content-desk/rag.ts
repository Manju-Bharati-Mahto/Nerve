/**
 * Content Desk → Ask AI. A published blog's doc is fetched from its link, and
 * the link and what is in the doc are added to the RAG's knowledge base, so
 * Ask AI can answer from it and cite it.
 *
 * The RAG is a separate service (POST /upload ingests a PDF or text file; its
 * token comes from GET /session-token in exchange for a Nerve session). Nerve
 * signs in as the person who published — the same exchange their browser makes
 * on the Ask AI page. The token is kept in memory only; after a restart the
 * import waits for the next publish, or for someone to press "Add to Ask AI".
 *
 * What is waiting is worked out from the blogs themselves (published, and no
 * finished import), so nothing is missed if a step is interrupted.
 */
import { createHash } from "node:crypto";
import { pool } from "../db.js";
import { config } from "../config.js";
import { getBlog, getReport, logActivity } from "./db.js";
import { ragDocument, ragFileName } from "./rules.js";
import { captureDocuments, queueDocs } from "./store.js";

const MAX_ATTEMPTS = 6;
const TOKEN_MS = 7.5 * 3_600_000; // the RAG's tokens last 8 hours
const UPLOAD_TIMEOUT_MS = 180_000; // it embeds the text before it answers

export interface RagState { status: "pending" | "imported" | "failed"; note: string | null; imported_at: string | null; filename: string; configured: boolean }

let token: { value: string; at: number } | null = null;

export async function ragState(blogId: string): Promise<RagState | null> {
  const { rows } = await pool.query(`SELECT status, note, imported_at, filename FROM cd_rag_documents WHERE blog_id = $1`, [blogId]);
  return rows[0] ? { ...rows[0], configured: !!config.ragApiUrl } : null;
}

/**
 * Publishing, correcting the links, or "Add to Ask AI": queue it and go.
 * The doc's content is fetched from its link; `refresh` fetches it again.
 */
export async function ragQueue(blogId: string, cookie: string | undefined, opts: { refresh?: boolean; by?: string | null } = {}): Promise<void> {
  const b = await getBlog(blogId);
  if (!b || b.status !== "published") return;
  // A fetch that failed or is waiting gets another go now: they may have just shared the doc.
  const { rowCount } = await pool.query(
    `UPDATE cd_documents SET status = 'pending', attempts = 0, next_try_at = NOW()
      WHERE blog_id = $1 AND kind = 'blog_final' AND drive_file_id IS NOT NULL AND status IN ('pending', 'failed')
        AND id = (SELECT MAX(id) FROM cd_documents WHERE blog_id = $1 AND kind = 'blog_final')`, [b.id]);
  const { rows: [have] } = await pool.query(`SELECT 1 FROM cd_documents WHERE blog_id = $1 AND kind = 'blog_final' LIMIT 1`, [b.id]);
  if (b.doc_url && !rowCount && (!have || opts.refresh)) {
    const r = await getReport(b.report_id);
    await queueDocs(pool, { lead_id: r?.lead_id ?? null, report_id: b.report_id, blog_id: b.id, created_by: opts.by ?? null },
      [{ kind: "blog_final", title: b.title, url: b.doc_url }]);
  }
  await pool.query(
    `INSERT INTO cd_rag_documents (blog_id, filename) VALUES ($1, $2)
     ON CONFLICT (blog_id) DO UPDATE SET status = 'pending', attempts = 0, next_try_at = NOW(), note = NULL, updated_at = NOW()`,
    [b.id, ragFileName(b)]);
  setTimeout(() => {
    (async () => {
      await signIn(cookie);
      // The final doc's copy comes first. Twice: a run already under way may have started before ours was queued.
      await captureDocuments(15); await captureDocuments(15);
      await runRagSync();
    })().catch(e => console.error("Content Desk → Ask AI failed:", e instanceof Error ? e.message : e));
  }, 500).unref?.();
}

/** Exchanges the signed-in person's Nerve session for a RAG token. Only the session cookie is passed on. */
async function signIn(cookie: string | undefined): Promise<void> {
  const session = cookie?.match(/(?:^|;\s*)(connect\.sid=[^;]+)/)?.[1];
  if (!config.ragApiUrl || !session) return;
  try {
    const res = await fetch(`${config.ragApiUrl}/session-token`, { headers: { cookie: session }, redirect: "error", signal: AbortSignal.timeout(20_000) });
    const body = await res.json().catch(() => ({})) as { access_token?: string };
    if (res.ok && body.access_token) token = { value: body.access_token, at: Date.now() };
    else console.error(`[content-desk] Ask AI sign-in answered ${res.status}.`);
  } catch (e) { console.error("[content-desk] Ask AI could not be reached:", e instanceof Error ? e.message : e); }
}

let running: Promise<number> | null = null;
export function runRagSync(limit = 10): Promise<number> {
  if (running) return running;
  running = sync(limit).finally(() => { running = null; });
  return running;
}

const note = (blogId: string, text: string) =>
  pool.query(`UPDATE cd_rag_documents SET note = $2, updated_at = NOW() WHERE blog_id = $1 AND note IS DISTINCT FROM $2`, [blogId, text]);

async function sync(limit: number): Promise<number> {
  const waiting = (await pool.query(
    `SELECT blog_id, filename, attempts, imported_at FROM cd_rag_documents WHERE status = 'pending' AND next_try_at <= NOW() ORDER BY created_at LIMIT $1`, [limit])).rows as
    { blog_id: string; filename: string; attempts: number; imported_at: string | null }[];
  let done = 0;
  for (const w of waiting) {
    const b = await getBlog(w.blog_id);
    if (!b) continue;
    // The published copy; failing that, the reviewed one (the same doc, a step earlier).
    const { rows: copies } = await pool.query(
      `SELECT kind, status, text, note, (data IS NOT NULL AND mime = 'application/pdf') AS pdf, CASE WHEN mime = 'application/pdf' THEN data END AS data
         FROM cd_documents WHERE blog_id = $1 AND kind IN ('blog_final', 'blog_reviewed')
        ORDER BY (kind = 'blog_final') DESC, id DESC`, [b.id]);
    const copy = copies.find(c => c.status === "stored" && (c.text?.trim() || c.pdf));
    const latest = copies.find(c => c.kind === "blog_final");
    if (latest?.status === "pending") { await note(b.id, latest.note ?? "Fetching the final doc…"); continue; }
    if (!copy) {
      const bad = copies.find(c => c.status === "failed" || c.status === "link");
      await note(b.id, `The final doc could not be read. ${bad?.note ?? "Check that the blog has a Google Doc link."} Then press “Add to Ask AI”.`);
      continue;
    }
    if (!config.ragApiUrl) { await note(b.id, "Ask AI isn't set up on this server."); continue; }
    if (!token || Date.now() - token.at > TOKEN_MS) { await note(b.id, "Waiting to sign in to Ask AI — press “Add to Ask AI”."); continue; }

    const isText = !!copy.text?.trim();
    const base = w.filename.replace(/\.[a-z]+$/, "");
    const txt = { name: `${base}.txt`, type: "text/plain", bytes: Buffer.from(ragDocument(b, isText ? copy.text : "The full blog is in the PDF of the same name."), "utf8") };
    const pdf = { name: `${base}.pdf`, type: "application/pdf", bytes: copy.data as Buffer };
    // A PDF cannot carry the links, so a short text file goes in beside it.
    const files = isText ? [txt] : [txt, pdf];
    const hash = createHash("sha256"); files.forEach(f => hash.update(f.bytes));
    const auth = { Authorization: `Bearer ${token.value}` };
    try {
      /* Replace, never add twice: the RAG keeps every chunk it is given, and a
         try that timed out on our side may have gone through on its side. */
      for (const name of [txt.name, pdf.name]) {
        await fetch(`${config.ragApiUrl}/documents/${encodeURIComponent(name)}`, { method: "DELETE", headers: auth, redirect: "error", signal: AbortSignal.timeout(30_000) }).catch(() => undefined);
      }
      let signedOut = false;
      for (const f of files) {
        const form = new FormData();
        form.append("file", new Blob([new Uint8Array(f.bytes)], { type: f.type }), f.name);
        const res = await fetch(`${config.ragApiUrl}/upload`, { method: "POST", headers: auth, body: form, redirect: "error", signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
        if (res.status === 401) { signedOut = true; break; }
        if (!res.ok) {
          const detail = ((await res.json().catch(() => ({}))) as { detail?: unknown }).detail;
          const e = new Error(`Ask AI refused it (${res.status})${typeof detail === "string" ? `: ${detail}` : ""}`) as Error & { permanent?: boolean };
          e.permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
          throw e;
        }
      }
      if (signedOut) { token = null; await note(b.id, "Waiting to sign in to Ask AI — press “Add to Ask AI”."); break; }
      await pool.query(
        `UPDATE cd_rag_documents SET status = 'imported', filename = $2, content_hash = $3, note = NULL, imported_at = NOW(), updated_at = NOW() WHERE blog_id = $1`,
        [b.id, txt.name, hash.digest("hex")]);
      const r = await getReport(b.report_id);
      await logActivity({ lead_id: r?.lead_id ?? null, report_id: b.report_id, actor_id: null, action: "rag_imported", detail: { blog_id: b.id, title: b.title, updated: !!w.imported_at } });
      done++;
    } catch (e) {
      const permanent = !!(e as { permanent?: boolean }).permanent || w.attempts + 1 >= MAX_ATTEMPTS;
      const why = (e as { permanent?: boolean }).permanent === undefined ? `Ask AI could not be reached: ${(e as Error).message}` : (e as Error).message;
      await pool.query(
        `UPDATE cd_rag_documents SET attempts = attempts + 1, note = $2, status = CASE WHEN $3 THEN 'failed' ELSE status END,
                next_try_at = NOW() + make_interval(mins => $4), updated_at = NOW() WHERE blog_id = $1`,
        [b.id, why.slice(0, 400), permanent, 5 * 2 ** w.attempts]);
    }
  }
  return done;
}
