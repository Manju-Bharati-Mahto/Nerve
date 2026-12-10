/**
 * Content Desk — tables and queries (docs/CONTENT_DESK_ARCHITECTURE.md §4).
 *
 * Self-bootstrapping (`bootstrapContentDesk`), `cd_` tables. A multi-row
 * write runs in one transaction on one client, and every awaited call inside
 * it is ON that client (server/db-pool-safety.test.ts): audit rows included.
 */
import { randomBytes } from "node:crypto";
import { pool } from "../db.js";
import { getSetting, setSetting } from "../settings-db.js";
import { ensureGoogleTable } from "./google.js";
import { bootstrapStore, captureSoon, queueDocs, type DocSpec } from "./store.js";
import {
  DEFAULT_REPORT_HOURS, RESUBMIT_HOURS, reportDueAt, parseLeadPermissions,
  type DeskPermission, type DeskPermissions,
  type BlogStatus,
  type AssignmentRole, type LeadSource, type LeadStatus, type Priority, type ReportStatus, type ReviewChecklist,
} from "./rules.js";

export const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;

export async function bootstrapContentDesk(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_series (
      id           TEXT PRIMARY KEY,
      name         TEXT NOT NULL,
      domain       TEXT NOT NULL DEFAULT 'Event',
      starts_on    DATE,
      ends_on      DATE,
      hold_reports BOOLEAN NOT NULL DEFAULT TRUE,
      released     BOOLEAN NOT NULL DEFAULT FALSE,
      created_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_leads (
      id            TEXT PRIMARY KEY,
      title         TEXT NOT NULL,
      details       TEXT NOT NULL DEFAULT '',
      domain        TEXT NOT NULL DEFAULT 'Other',
      venue         TEXT NOT NULL DEFAULT '',
      starts_at     TIMESTAMPTZ NOT NULL,
      ends_at       TIMESTAMPTZ,
      source        TEXT NOT NULL DEFAULT 'self',
      source_note   TEXT NOT NULL DEFAULT '',
      contact_name  TEXT NOT NULL DEFAULT '',
      contact_phone TEXT NOT NULL DEFAULT '',
      priority      SMALLINT NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
      series_id     TEXT REFERENCES cd_series(id) ON DELETE SET NULL,
      status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','planned','covered','dropped')),
      drop_reason   TEXT NOT NULL DEFAULT '',
      created_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_leads_starts_idx ON cd_leads(starts_at)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_assignments (
      id          TEXT PRIMARY KEY,
      lead_id     TEXT NOT NULL REFERENCES cd_leads(id) ON DELETE CASCADE,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role        TEXT NOT NULL DEFAULT 'reporter' CHECK (role IN ('reporter','interviewer','photos')),
      slot_start  TIMESTAMPTZ,
      slot_end    TIMESTAMPTZ,
      note        TEXT NOT NULL DEFAULT '',
      assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (lead_id, user_id)
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_assignments_user_idx ON cd_assignments(user_id)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_reports (
      id                 TEXT PRIMARY KEY,
      assignment_id      TEXT NOT NULL UNIQUE REFERENCES cd_assignments(id) ON DELETE CASCADE,
      lead_id            TEXT NOT NULL REFERENCES cd_leads(id) ON DELETE CASCADE,
      author_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      headline           TEXT NOT NULL DEFAULT '',
      body               TEXT NOT NULL DEFAULT '',
      submitted_body     TEXT,
      people             JSONB NOT NULL DEFAULT '[]'::jsonb,
      links              JSONB NOT NULL DEFAULT '[]'::jsonb,
      status             TEXT NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft','submitted','in_review','changes_requested','approved','sent')),
      due_at             TIMESTAMPTZ NOT NULL,
      first_submitted_at TIMESTAMPTZ,
      submitted_at       TIMESTAMPTZ,
      sent_back_count    INTEGER NOT NULL DEFAULT 0,
      reviewer_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
      review_note        TEXT NOT NULL DEFAULT '',
      checklist          JSONB NOT NULL DEFAULT '{}'::jsonb,
      approved_at        TIMESTAMPTZ,
      photo_folder_id    TEXT,
      photo_folder_url   TEXT,
      no_photos          BOOLEAN NOT NULL DEFAULT FALSE,
      tracker_range      TEXT,
      sent_at            TIMESTAMPTZ,
      sent_by            TEXT REFERENCES users(id) ON DELETE SET NULL,
      entry_id           TEXT,
      version            INTEGER NOT NULL DEFAULT 1,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_reports_status_idx ON cd_reports(status, due_at)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_photos (
      id            TEXT PRIMARY KEY,
      report_id     TEXT NOT NULL REFERENCES cd_reports(id) ON DELETE CASCADE,
      drive_file_id TEXT NOT NULL,
      name          TEXT NOT NULL,
      mime          TEXT NOT NULL DEFAULT '',
      size          BIGINT,
      credit        TEXT NOT NULL DEFAULT '',
      uploaded_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_activity (
      id        BIGSERIAL PRIMARY KEY,
      lead_id   TEXT,
      report_id TEXT,
      actor_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
      action    TEXT NOT NULL,
      detail    JSONB NOT NULL DEFAULT '{}'::jsonb,
      at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_activity_lead_idx ON cd_activity(lead_id, at DESC)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_notifications (
      id         BIGSERIAL PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind       TEXT NOT NULL,
      title      TEXT NOT NULL,
      body       TEXT NOT NULL DEFAULT '',
      link       TEXT NOT NULL DEFAULT '',
      dedupe_key TEXT UNIQUE,
      read_at    TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_notifications_user_idx ON cd_notifications(user_id, created_at DESC)`);
  // A report is handed in as a document: a link (Google Doc / Drive) or an uploaded PDF.
  await pool.query(`
    ALTER TABLE cd_reports
      ADD COLUMN IF NOT EXISTS doc_url   TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS file_name TEXT,
      ADD COLUMN IF NOT EXISTS file_size BIGINT`);
  // The PDF itself. Kept in the database, not uploads/, which is served publicly.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_report_files (
      report_id   TEXT PRIMARY KEY REFERENCES cd_reports(id) ON DELETE CASCADE,
      data        BYTEA NOT NULL,
      uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  // Desk jobs the Content Admin gives to content-team accounts. One person may hold both.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_member_roles (
      user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      blog_reviewer BOOLEAN NOT NULL DEFAULT FALSE,
      publisher     BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_blogs (
      id           TEXT PRIMARY KEY,
      report_id    TEXT NOT NULL REFERENCES cd_reports(id) ON DELETE CASCADE,
      title        TEXT NOT NULL,
      doc_url      TEXT NOT NULL DEFAULT '',
      writer_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
      reviewer_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
      publisher_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      status       TEXT NOT NULL DEFAULT 'writing'
                   CHECK (status IN ('writing','in_review','changes_requested','reviewed','published')),
      review_note  TEXT NOT NULL DEFAULT '',
      submitted_at TIMESTAMPTZ,
      reviewed_at  TIMESTAMPTZ,
      published_at TIMESTAMPTZ,
      live_url     TEXT NOT NULL DEFAULT '',
      medium_url   TEXT NOT NULL DEFAULT '',
      version      INTEGER NOT NULL DEFAULT 1,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_blogs_report_idx ON cd_blogs(report_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_blogs_status_idx ON cd_blogs(status)`);
  // Comments on the live board, pinned to a row and a column like a comment on a sheet cell.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_board_comments (
      id          BIGSERIAL PRIMARY KEY,
      lead_id     TEXT NOT NULL REFERENCES cd_leads(id) ON DELETE CASCADE,
      row_key     TEXT NOT NULL,
      column_key  TEXT NOT NULL DEFAULT 'row',
      body        TEXT NOT NULL,
      author_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ,
      resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cd_board_comments_lead_idx ON cd_board_comments(lead_id, created_at)`);
  // The person who told us: their email, and what they have been told about who is coming.
  await pool.query(`
    ALTER TABLE cd_leads
      ADD COLUMN IF NOT EXISTS contact_email    TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_told_key TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_told_at  TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS contact_due_at   TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS contact_tries    INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS contact_error    TEXT`);
  // Published blogs on their way into Ask AI's knowledge base (rag.ts).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cd_rag_documents (
      blog_id      TEXT PRIMARY KEY REFERENCES cd_blogs(id) ON DELETE CASCADE,
      filename     TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','imported','failed')),
      note         TEXT,
      attempts     INTEGER NOT NULL DEFAULT 0,
      next_try_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      content_hash TEXT,
      imported_at  TIMESTAMPTZ,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await ensureGoogleTable();
  await bootstrapStore();
}

// ── Settings ───────────────────────────────────────────────────────────────

export async function reportHours(): Promise<number> {
  const n = Number(await getSetting("content.report_hours"));
  return Number.isFinite(n) && n >= 1 && n <= 24 * 14 ? n : DEFAULT_REPORT_HOURS;
}
export async function setReportHours(h: number): Promise<void> {
  await setSetting("content.report_hours", String(h));
}

/** What the Team Lead may do — chosen by the Content Admin in Desk settings. */
export async function leadPermissions(): Promise<DeskPermissions> {
  return parseLeadPermissions(await getSetting("content.lead_permissions"));
}
export async function setLeadPermissions(p: DeskPermissions): Promise<void> {
  await setSetting("content.lead_permissions", JSON.stringify(p));
}

/** The token in the public lead link, created on first ask. */
export async function leadLinkToken(rotate = false): Promise<string> {
  const cur = await getSetting("content.lead_link_token");
  if (cur && !rotate) return cur;
  const next = randomBytes(18).toString("base64url");
  await setSetting("content.lead_link_token", next);
  return next;
}

// ── People ─────────────────────────────────────────────────────────────────

export interface DeskPerson { id: string; name: string; email: string; role: string }

/** Active content-team members (and nobody else) — who can be assigned. */
export async function listDeskPeople(): Promise<DeskPerson[]> {
  const { rows } = await pool.query(
    `SELECT id, full_name AS name, email, role FROM users
      WHERE team = 'content' AND COALESCE(status, 'active') = 'active'
      ORDER BY full_name`);
  return rows as DeskPerson[];
}

/** Desk managers to notify: the content team's admins and leads. */
/** The Content Admins, plus the Team Leads when they hold `permission` (or any, if none is named). */
export async function listDeskManagers(permission?: DeskPermission): Promise<DeskPerson[]> {
  const { rows } = await pool.query(
    `SELECT id, full_name AS name, email, role FROM users
      WHERE team = 'content' AND role IN ('admin','sub_admin') AND COALESCE(status, 'active') = 'active'`);
  if (!permission) return rows as DeskPerson[];
  const lead = await leadPermissions();
  return (rows as DeskPerson[]).filter(r => r.role === "admin" || lead[permission]);
}

// ── Series ─────────────────────────────────────────────────────────────────

export interface Series {
  id: string; name: string; domain: string; starts_on: string | null; ends_on: string | null;
  hold_reports: boolean; released: boolean; created_at: string;
}

export async function listSeries(): Promise<Series[]> {
  const { rows } = await pool.query(
    `SELECT id, name, domain, to_char(starts_on,'YYYY-MM-DD') AS starts_on, to_char(ends_on,'YYYY-MM-DD') AS ends_on,
            hold_reports, released, created_at FROM cd_series ORDER BY COALESCE(starts_on, created_at::date) DESC`);
  return rows as Series[];
}

export async function createSeries(s: { name: string; domain: string; starts_on: string | null; ends_on: string | null; hold_reports: boolean }, actorId: string): Promise<Series> {
  const id = newId("ser");
  await pool.query(
    `INSERT INTO cd_series (id, name, domain, starts_on, ends_on, hold_reports, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, s.name, s.domain, s.starts_on, s.ends_on, s.hold_reports, actorId]);
  return (await listSeries()).find(x => x.id === id)!;
}

export async function updateSeries(id: string, patch: Partial<Pick<Series, "name" | "domain" | "starts_on" | "ends_on" | "hold_reports" | "released">>): Promise<void> {
  const keys = Object.keys(patch).filter(k => ["name", "domain", "starts_on", "ends_on", "hold_reports", "released"].includes(k));
  if (!keys.length) return;
  await pool.query(`UPDATE cd_series SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`,
    [id, ...keys.map(k => (patch as Record<string, unknown>)[k])]);
}

// ── Leads ──────────────────────────────────────────────────────────────────

export interface LeadInput {
  title: string; details: string; domain: string; venue: string;
  starts_at: string; ends_at: string | null;
  source: LeadSource; source_note: string; contact_name: string; contact_phone: string; contact_email: string;
  priority: Priority; series_id: string | null;
}

export interface AssignmentView {
  id: string; user_id: string; user_name: string; role: AssignmentRole;
  slot_start: string | null; slot_end: string | null; note: string;
  report_id: string; report_status: ReportStatus; due_at: string; submitted_at: string | null;
}

export interface Lead extends LeadInput {
  id: string; status: LeadStatus; drop_reason: string;
  created_by: string | null; created_by_name: string | null; created_at: string; updated_at: string;
  series_name: string | null;
  /** The contact's "who is coming" email: what they were last told, when, and when the next goes out. */
  contact_told_key: string; contact_told_at: string | null; contact_due_at: string | null; contact_error: string | null;
  assignments: AssignmentView[];
}

const LEAD_SELECT = `
  SELECT l.*, cu.full_name AS created_by_name, s.name AS series_name,
         COALESCE((
           SELECT json_agg(json_build_object(
             'id', a.id, 'user_id', a.user_id, 'user_name', u.full_name, 'role', a.role,
             'slot_start', a.slot_start, 'slot_end', a.slot_end, 'note', a.note,
             'report_id', r.id, 'report_status', r.status, 'due_at', r.due_at, 'submitted_at', r.submitted_at)
             ORDER BY a.slot_start NULLS LAST, u.full_name)
             FROM cd_assignments a JOIN users u ON u.id = a.user_id
             JOIN cd_reports r ON r.assignment_id = a.id
            WHERE a.lead_id = l.id), '[]'::json) AS assignments
    FROM cd_leads l
    LEFT JOIN users cu ON cu.id = l.created_by
    LEFT JOIN cd_series s ON s.id = l.series_id`;

export async function listLeads(f: { from?: string; to?: string; status?: string } = {}): Promise<Lead[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.from) { params.push(f.from); where.push(`l.starts_at >= $${params.length}`); }
  if (f.to) { params.push(f.to); where.push(`l.starts_at < $${params.length}`); }
  if (f.status) { params.push(f.status); where.push(`l.status = $${params.length}`); }
  const { rows } = await pool.query(
    `${LEAD_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY l.starts_at ASC LIMIT 500`, params);
  return rows as Lead[];
}

export async function getLead(id: string): Promise<Lead | null> {
  const { rows } = await pool.query(`${LEAD_SELECT} WHERE l.id = $1`, [id]);
  return (rows[0] as Lead | undefined) ?? null;
}

export async function createLead(input: LeadInput, actorId: string | null): Promise<Lead> {
  const id = newId("lead");
  await pool.query(
    `INSERT INTO cd_leads (id, title, details, domain, venue, starts_at, ends_at, source, source_note,
       contact_name, contact_phone, priority, series_id, created_by, contact_email)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [id, input.title, input.details, input.domain, input.venue, input.starts_at, input.ends_at, input.source,
      input.source_note, input.contact_name, input.contact_phone, input.priority, input.series_id, actorId, input.contact_email]);
  await logActivity({ lead_id: id, actor_id: actorId, action: "lead_created", detail: { source: input.source } });
  return (await getLead(id))!;
}

/**
 * Edits a lead. When its time changes, the open reports' deadlines move with
 * it — a session moved to tomorrow must not make today's reporters late.
 */
export async function updateLead(id: string, patch: Partial<LeadInput & { status: LeadStatus; drop_reason: string }>, actorId: string): Promise<Lead | null> {
  const allowed = ["title", "details", "domain", "venue", "starts_at", "ends_at", "source", "source_note",
    "contact_name", "contact_phone", "contact_email", "priority", "series_id", "status", "drop_reason"];
  const keys = Object.keys(patch).filter(k => allowed.includes(k));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (keys.length) {
      await client.query(
        `UPDATE cd_leads SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = NOW() WHERE id = $1`,
        [id, ...keys.map(k => (patch as Record<string, unknown>)[k])]);
    }
    if (patch.starts_at !== undefined || patch.ends_at !== undefined) {
      const hours = Number((await client.query(`SELECT value FROM app_settings WHERE key = 'content.report_hours'`)).rows[0]?.value) || DEFAULT_REPORT_HOURS;
      const { rows } = await client.query(
        `SELECT r.id, a.slot_end, l.starts_at, l.ends_at FROM cd_reports r
           JOIN cd_assignments a ON a.id = r.assignment_id JOIN cd_leads l ON l.id = r.lead_id
          WHERE r.lead_id = $1 AND r.status = 'draft'`, [id]);
      for (const r of rows) {
        await client.query(`UPDATE cd_reports SET due_at = $2, updated_at = NOW() WHERE id = $1`,
          [r.id, reportDueAt({ starts_at: r.starts_at, ends_at: r.ends_at }, r.slot_end, hours)]);
      }
    }
    await client.query(ACTIVITY_SQL, activityRow({ lead_id: id, actor_id: actorId, action: "lead_updated", detail: { fields: keys } }));
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return getLead(id);
}

export async function deleteLead(id: string): Promise<void> {
  await pool.query(`DELETE FROM cd_leads WHERE id = $1`, [id]);
}

// ── Assignments ────────────────────────────────────────────────────────────

/** Someone's bookings in a window — what a new assignment is checked against. */
export async function bookingsFor(userId: string, fromIso: string, toIso: string): Promise<Array<{
  assignment_id: string; lead_id: string; title: string; domain: string; starts_at: string; ends_at: string | null;
}>> {
  const { rows } = await pool.query(
    `SELECT a.id AS assignment_id, l.id AS lead_id, l.title, l.domain,
            COALESCE(a.slot_start, l.starts_at) AS starts_at, COALESCE(a.slot_end, l.ends_at) AS ends_at
       FROM cd_assignments a JOIN cd_leads l ON l.id = a.lead_id
      WHERE a.user_id = $1 AND l.status <> 'dropped'
        AND COALESCE(a.slot_start, l.starts_at) >= $2 AND COALESCE(a.slot_start, l.starts_at) < $3`,
    [userId, fromIso, toIso]);
  return rows;
}

/** Assigns a person (and opens their draft report with its deadline). */
export async function assign(leadId: string, a: {
  user_id: string; role: AssignmentRole; slot_start: string | null; slot_end: string | null; note: string;
}, actorId: string): Promise<{ assignment_id: string; report_id: string; due_at: Date }> {
  const hours = await reportHours();
  const assignmentId = newId("asg");
  const reportId = newId("rep");
  let dueAt: Date;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lead = (await client.query(`SELECT starts_at, ends_at, status FROM cd_leads WHERE id = $1 FOR UPDATE`, [leadId])).rows[0];
    if (!lead) throw new DeskError("That lead no longer exists.", 404);
    dueAt = reportDueAt(lead, a.slot_end, hours);
    await client.query(
      `INSERT INTO cd_assignments (id, lead_id, user_id, role, slot_start, slot_end, note, assigned_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [assignmentId, leadId, a.user_id, a.role, a.slot_start, a.slot_end, a.note, actorId]);
    await client.query(
      `INSERT INTO cd_reports (id, assignment_id, lead_id, author_id, due_at) VALUES ($1,$2,$3,$4,$5)`,
      [reportId, assignmentId, leadId, a.user_id, dueAt]);
    if (lead.status === "new") await client.query(`UPDATE cd_leads SET status = 'planned', updated_at = NOW() WHERE id = $1`, [leadId]);
    const who = (await client.query(`SELECT full_name FROM users WHERE id = $1`, [a.user_id])).rows[0]?.full_name ?? null;
    await client.query(ACTIVITY_SQL, activityRow({
      lead_id: leadId, report_id: reportId, actor_id: actorId, action: "assigned",
      detail: { user_id: a.user_id, user_name: who, role: a.role, due_at: dueAt.toISOString() },
    }));
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    if ((e as { code?: string }).code === "23505") throw new DeskError("That person is already on this lead.", 409);
    throw e;
  } finally {
    client.release();
  }
  return { assignment_id: assignmentId, report_id: reportId, due_at: dueAt };
}

export async function getAssignment(id: string): Promise<{ id: string; lead_id: string; user_id: string; report_status: ReportStatus } | null> {
  const { rows } = await pool.query(
    `SELECT a.id, a.lead_id, a.user_id, r.status AS report_status
       FROM cd_assignments a JOIN cd_reports r ON r.assignment_id = a.id WHERE a.id = $1`, [id]);
  return rows[0] ?? null;
}

export async function unassign(id: string, actorId: string): Promise<void> {
  const a = await getAssignment(id);
  if (!a) return;
  await pool.query(`DELETE FROM cd_assignments WHERE id = $1`, [id]);
  await logActivity({ lead_id: a.lead_id, actor_id: actorId, action: "unassigned", detail: { user_id: a.user_id } });
}

// ── Reports ────────────────────────────────────────────────────────────────

export interface Person { name: string; designation?: string; contact?: string; linkedin?: string; quote?: string }

export interface ReportRow {
  id: string; assignment_id: string; lead_id: string; author_id: string; author_name: string;
  headline: string; body: string; submitted_body: string | null; people: Person[]; links: string[];
  doc_url: string; file_name: string | null; file_size: number | null; blog_count: number;
  status: ReportStatus; due_at: string; first_submitted_at: string | null; submitted_at: string | null;
  sent_back_count: number; reviewer_id: string | null; reviewer_name: string | null; review_note: string;
  checklist: Partial<ReviewChecklist>; approved_at: string | null;
  photo_folder_id: string | null; photo_folder_url: string | null; no_photos: boolean; photo_count: number;
  tracker_range: string | null; sent_at: string | null; entry_id: string | null; version: number; updated_at: string;
  // From the lead and the assignment:
  lead_title: string; domain: string; venue: string; starts_at: string; ends_at: string | null;
  priority: Priority; series_id: string | null; series_name: string | null;
  series_hold: boolean | null; series_released: boolean | null;
  role: AssignmentRole; slot_start: string | null; slot_end: string | null;
}

const REPORT_SELECT = `
  SELECT r.*, au.full_name AS author_name, ru.full_name AS reviewer_name,
         (SELECT COUNT(*)::int FROM cd_photos p WHERE p.report_id = r.id) AS photo_count,
         (SELECT COUNT(*)::int FROM cd_blogs b WHERE b.report_id = r.id) AS blog_count,
         l.title AS lead_title, l.domain, l.venue, l.starts_at, l.ends_at, l.priority, l.series_id,
         s.name AS series_name, s.hold_reports AS series_hold, s.released AS series_released,
         a.role, a.slot_start, a.slot_end
    FROM cd_reports r
    JOIN cd_assignments a ON a.id = r.assignment_id
    JOIN cd_leads l ON l.id = r.lead_id
    JOIN users au ON au.id = r.author_id
    LEFT JOIN users ru ON ru.id = r.reviewer_id
    LEFT JOIN cd_series s ON s.id = l.series_id`;

export async function listReports(f: { author_id?: string; statuses?: ReportStatus[]; series_id?: string; lead_id?: string; since?: string } = {}): Promise<ReportRow[]> {
  const where: string[] = ["l.status <> 'dropped'"];
  const params: unknown[] = [];
  if (f.author_id) { params.push(f.author_id); where.push(`r.author_id = $${params.length}`); }
  if (f.statuses?.length) { params.push(f.statuses); where.push(`r.status = ANY($${params.length})`); }
  if (f.series_id) { params.push(f.series_id); where.push(`l.series_id = $${params.length}`); }
  if (f.lead_id) { params.push(f.lead_id); where.push(`r.lead_id = $${params.length}`); }
  if (f.since) { params.push(f.since); where.push(`l.starts_at >= $${params.length}`); }
  const { rows } = await pool.query(
    `${REPORT_SELECT} WHERE ${where.join(" AND ")} ORDER BY l.priority ASC, r.due_at ASC LIMIT 1000`, params);
  return rows as ReportRow[];
}

export async function getReport(id: string): Promise<ReportRow | null> {
  const { rows } = await pool.query(`${REPORT_SELECT} WHERE r.id = $1`, [id]);
  return (rows[0] as ReportRow | undefined) ?? null;
}

export class DeskError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = "DeskError"; }
}

/**
 * Saves the report's text. `expectedVersion` guards against two people
 * (reporter and reviewer) overwriting each other: a stale save is refused.
 */
export async function saveReportText(id: string, t: { headline: string; body: string; people: Person[]; links: string[]; doc_url: string }, expectedVersion: number): Promise<ReportRow> {
  const { rowCount } = await pool.query(
    `UPDATE cd_reports SET headline = $2, body = $3, people = $4::jsonb, links = $5::jsonb, doc_url = $7,
            version = version + 1, updated_at = NOW()
      WHERE id = $1 AND version = $6`,
    [id, t.headline, t.body, JSON.stringify(t.people), JSON.stringify(t.links), expectedVersion, t.doc_url]);
  if (!rowCount) throw new DeskError("Someone else changed this report while you were editing. Reload to see their changes.", 409);
  return (await getReport(id))!;
}

/** Moves a report along, setting whatever goes with that step. */
export async function setReportState(id: string, to: ReportStatus, fields: Record<string, unknown>, activity: { actor_id: string; action: string; detail?: Record<string, unknown> }, docs: DocSpec[] = []): Promise<ReportRow> {
  const keys = Object.keys(fields);
  const client = await pool.connect();
  let leadId: string | null = null;
  let waiting = 0;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `UPDATE cd_reports SET status = $2${keys.map((k, i) => `, ${k} = $${i + 3}`).join("")},
              version = version + 1, updated_at = NOW()
        WHERE id = $1 RETURNING lead_id`,
      [id, to, ...keys.map(k => fields[k])]);
    leadId = rows[0]?.lead_id ?? null;
    if (!leadId) throw new DeskError("That report no longer exists.", 404);
    // A lead is "covered" once someone has handed in a report for it.
    if (to === "submitted") {
      await client.query(`UPDATE cd_leads SET status = 'covered', updated_at = NOW() WHERE id = $1 AND status IN ('new','planned')`, [leadId]);
    }
    const act = await client.query(ACTIVITY_SQL, activityRow({ lead_id: leadId, report_id: id, ...activity }));
    // A copy of the work as it was handed in, tied to this step of the history.
    if (docs.length) waiting = await queueDocs(client, { lead_id: leadId, report_id: id, activity_id: Number(act.rows[0].id), created_by: activity.actor_id }, docs);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  if (waiting) captureSoon();
  return (await getReport(id))!;
}

export const resubmitDueAt = (now: Date) => new Date(now.getTime() + RESUBMIT_HOURS * 3_600_000);

// ── The reporter's PDF ─────────────────────────────────────────────────────

export async function saveReportFile(reportId: string, f: { name: string; data: Buffer }, actorId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO cd_report_files (report_id, data, uploaded_by) VALUES ($1,$2,$3)
       ON CONFLICT (report_id) DO UPDATE SET data = EXCLUDED.data, uploaded_by = EXCLUDED.uploaded_by, uploaded_at = NOW()`,
      [reportId, f.data, actorId]);
    const { rows } = await client.query(
      `UPDATE cd_reports SET file_name = $2, file_size = $3, version = version + 1, updated_at = NOW() WHERE id = $1 RETURNING lead_id`,
      [reportId, f.name, f.data.length]);
    await client.query(ACTIVITY_SQL, activityRow({ lead_id: rows[0]?.lead_id ?? null, report_id: reportId, actor_id: actorId, action: "file_attached", detail: { name: f.name } }));
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function getReportFile(reportId: string): Promise<{ name: string; data: Buffer } | null> {
  const { rows } = await pool.query(
    `SELECT r.file_name AS name, f.data FROM cd_report_files f JOIN cd_reports r ON r.id = f.report_id WHERE f.report_id = $1`, [reportId]);
  return rows[0] ?? null;
}

export async function removeReportFile(reportId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM cd_report_files WHERE report_id = $1`, [reportId]);
    await client.query(`UPDATE cd_reports SET file_name = NULL, file_size = NULL, version = version + 1, updated_at = NOW() WHERE id = $1`, [reportId]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

// ── Blog reviewers and publishers ──────────────────────────────────────────

export interface MemberRoles { blog_reviewer: boolean; publisher: boolean }

export async function memberRolesOf(userId: string): Promise<MemberRoles> {
  const { rows } = await pool.query(`SELECT blog_reviewer, publisher FROM cd_member_roles WHERE user_id = $1`, [userId]);
  return rows[0] ?? { blog_reviewer: false, publisher: false };
}

/** Every active content-team account with the desk jobs it holds. */
export async function listMemberRoles(): Promise<Array<DeskPerson & MemberRoles>> {
  const { rows } = await pool.query(
    `SELECT u.id, u.full_name AS name, u.email, u.role,
            COALESCE(m.blog_reviewer, FALSE) AS blog_reviewer, COALESCE(m.publisher, FALSE) AS publisher
       FROM users u LEFT JOIN cd_member_roles m ON m.user_id = u.id
      WHERE u.team = 'content' AND COALESCE(u.status, 'active') = 'active'
      ORDER BY u.full_name`);
  return rows;
}

export async function setMemberRoles(userId: string, r: MemberRoles): Promise<void> {
  await pool.query(
    `INSERT INTO cd_member_roles (user_id, blog_reviewer, publisher) VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE SET blog_reviewer = EXCLUDED.blog_reviewer, publisher = EXCLUDED.publisher, updated_at = NOW()`,
    [userId, r.blog_reviewer, r.publisher]);
}

/** Who reviews blogs or publishes them. The Content Admins stand in when nobody holds the job. */
export async function listHolders(job: keyof MemberRoles): Promise<DeskPerson[]> {
  const { rows } = await pool.query(
    `SELECT u.id, u.full_name AS name, u.email, u.role FROM cd_member_roles m JOIN users u ON u.id = m.user_id
      WHERE m.${job === "publisher" ? "publisher" : "blog_reviewer"} AND u.team = 'content' AND COALESCE(u.status, 'active') = 'active'
      ORDER BY u.full_name`);
  return rows as DeskPerson[];
}

export async function listContentAdmins(): Promise<DeskPerson[]> {
  const { rows } = await pool.query(
    `SELECT id, full_name AS name, email, role FROM users
      WHERE team = 'content' AND role IN ('admin','super_admin') AND COALESCE(status, 'active') = 'active'`);
  return rows as DeskPerson[];
}

// ── Blogs ──────────────────────────────────────────────────────────────────

export interface Blog {
  id: string; report_id: string; title: string; doc_url: string;
  writer_id: string | null; writer_name: string | null;
  reviewer_id: string | null; reviewer_name: string | null;
  publisher_id: string | null; publisher_name: string | null;
  status: BlogStatus; review_note: string;
  submitted_at: string | null; reviewed_at: string | null; published_at: string | null;
  live_url: string; medium_url: string; version: number; created_at: string; updated_at: string;
  // From the report:
  report_headline: string; lead_title: string; domain: string; starts_at: string; author_name: string;
  photo_folder_url: string | null;
}

const BLOG_SELECT = `
  SELECT b.*, wu.full_name AS writer_name, vu.full_name AS reviewer_name, pu.full_name AS publisher_name,
         r.headline AS report_headline, l.title AS lead_title, l.domain, l.starts_at, au.full_name AS author_name,
         r.photo_folder_url
    FROM cd_blogs b
    JOIN cd_reports r ON r.id = b.report_id
    JOIN cd_leads l ON l.id = r.lead_id
    JOIN users au ON au.id = r.author_id
    LEFT JOIN users wu ON wu.id = b.writer_id
    LEFT JOIN users vu ON vu.id = b.reviewer_id
    LEFT JOIN users pu ON pu.id = b.publisher_id`;

export async function listBlogs(f: { report_id?: string; report_ids?: string[]; statuses?: BlogStatus[]; reviewer_id?: string } = {}): Promise<Blog[]> {
  const where: string[] = ["TRUE"];
  const params: unknown[] = [];
  if (f.report_id) { params.push(f.report_id); where.push(`b.report_id = $${params.length}`); }
  if (f.report_ids) { params.push(f.report_ids); where.push(`b.report_id = ANY($${params.length})`); }
  if (f.statuses?.length) { params.push(f.statuses); where.push(`b.status = ANY($${params.length})`); }
  if (f.reviewer_id) { params.push(f.reviewer_id); where.push(`b.reviewer_id = $${params.length}`); }
  const { rows } = await pool.query(
    `${BLOG_SELECT} WHERE ${where.join(" AND ")}
      ORDER BY (b.status = 'published'), COALESCE(b.published_at, b.updated_at) DESC LIMIT ${f.report_ids ? 5000 : 500}`, params);
  return rows as Blog[];
}

export async function getBlog(id: string): Promise<Blog | null> {
  const { rows } = await pool.query(`${BLOG_SELECT} WHERE b.id = $1`, [id]);
  return (rows[0] as Blog | undefined) ?? null;
}

export async function createBlog(b: { report_id: string; title: string; doc_url: string; reviewer_id: string | null }, actorId: string): Promise<Blog> {
  const id = newId("bl");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(`SELECT lead_id FROM cd_reports WHERE id = $1`, [b.report_id]);
    if (!rows[0]) throw new DeskError("That report no longer exists.", 404);
    await client.query(
      `INSERT INTO cd_blogs (id, report_id, title, doc_url, writer_id, reviewer_id) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, b.report_id, b.title, b.doc_url, actorId, b.reviewer_id]);
    await client.query(ACTIVITY_SQL, activityRow({ lead_id: rows[0].lead_id, report_id: b.report_id, actor_id: actorId, action: "blog_started", detail: { blog_id: id, title: b.title } }));
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return (await getBlog(id))!;
}

/** Edits the blog's details; `expectedVersion` refuses a stale save. */
export async function updateBlog(id: string, patch: Partial<Pick<Blog, "title" | "doc_url" | "reviewer_id" | "live_url" | "medium_url">>, expectedVersion: number): Promise<Blog> {
  const keys = Object.keys(patch).filter(k => ["title", "doc_url", "reviewer_id", "live_url", "medium_url"].includes(k)) as Array<keyof typeof patch>;
  const { rowCount } = await pool.query(
    `UPDATE cd_blogs SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(", ")}${keys.length ? "," : ""}
            version = version + 1, updated_at = NOW()
      WHERE id = $1 AND version = $2`,
    [id, expectedVersion, ...keys.map(k => patch[k])]);
  if (!rowCount) throw new DeskError("Someone else changed this blog while you were editing. Reload to see their changes.", 409);
  return (await getBlog(id))!;
}

/** Moves a blog along (the caller has checked the move with blogTransition). */
export async function setBlogState(id: string, from: BlogStatus, to: BlogStatus, fields: Record<string, unknown>, activity: { actor_id: string; action: string; detail?: Record<string, unknown> }, docs: DocSpec[] = []): Promise<Blog> {
  const keys = Object.keys(fields);
  const client = await pool.connect();
  let waiting = 0;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `UPDATE cd_blogs b SET status = $3${keys.map((k, i) => `, ${k} = $${i + 4}`).join("")},
              version = b.version + 1, updated_at = NOW()
         FROM cd_reports r
        WHERE b.id = $1 AND b.status = $2 AND r.id = b.report_id
        RETURNING b.report_id, r.lead_id, b.title`,
      [id, from, to, ...keys.map(k => fields[k])]);
    if (!rows[0]) throw new DeskError("This blog moved on while you were looking at it. Reload to see where it is.", 409);
    const act = await client.query(ACTIVITY_SQL, activityRow({
      lead_id: rows[0].lead_id, report_id: rows[0].report_id, actor_id: activity.actor_id, action: activity.action,
      detail: { blog_id: id, title: rows[0].title, ...(activity.detail ?? {}) },
    }));
    if (docs.length) {
      waiting = await queueDocs(client, { lead_id: rows[0].lead_id, report_id: rows[0].report_id, blog_id: id, activity_id: Number(act.rows[0].id), created_by: activity.actor_id }, docs);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  if (waiting) captureSoon();
  return (await getBlog(id))!;
}

export async function deleteBlog(id: string): Promise<void> {
  await pool.query(`DELETE FROM cd_blogs WHERE id = $1`, [id]);
}

/** Names for user ids — to fill in history recorded before names were kept with each step. */
export async function userNames(ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const { rows } = await pool.query(`SELECT id, full_name FROM users WHERE id = ANY($1)`, [ids]);
  return Object.fromEntries(rows.map(r => [r.id, r.full_name]));
}

// ── Live board comments ────────────────────────────────────────────────────

export interface BoardComment {
  id: number; lead_id: string; row_key: string; column_key: string; body: string;
  author_id: string | null; author_name: string | null; created_at: string;
  resolved_at: string | null; resolved_by_name: string | null;
}

const COMMENT_SELECT = `
  SELECT c.id::int AS id, c.lead_id, c.row_key, c.column_key, c.body, c.author_id, au.full_name AS author_name, c.created_at,
         c.resolved_at, ru.full_name AS resolved_by_name
    FROM cd_board_comments c
    LEFT JOIN users au ON au.id = c.author_id
    LEFT JOIN users ru ON ru.id = c.resolved_by`;

export async function listBoardComments(leadIds: string[]): Promise<BoardComment[]> {
  if (!leadIds.length) return [];
  const { rows } = await pool.query(`${COMMENT_SELECT} WHERE c.lead_id = ANY($1) ORDER BY c.created_at`, [leadIds]);
  return rows as BoardComment[];
}

export async function getBoardComment(id: number): Promise<BoardComment | null> {
  const { rows } = await pool.query(`${COMMENT_SELECT} WHERE c.id = $1`, [id]);
  return (rows[0] as BoardComment | undefined) ?? null;
}

export async function addBoardComment(c: { lead_id: string; row_key: string; column_key: string; body: string; author_id: string }): Promise<BoardComment> {
  const { rows } = await pool.query(
    `INSERT INTO cd_board_comments (lead_id, row_key, column_key, body, author_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [c.lead_id, c.row_key, c.column_key, c.body, c.author_id]);
  return (await getBoardComment(Number(rows[0].id)))!;
}

export async function setBoardCommentResolved(id: number, resolved: boolean, actorId: string): Promise<BoardComment | null> {
  await pool.query(
    `UPDATE cd_board_comments SET resolved_at = ${resolved ? "NOW()" : "NULL"}, resolved_by = ${resolved ? "$2" : "NULL"} WHERE id = $1`,
    resolved ? [id, actorId] : [id]);
  return getBoardComment(id);
}

export async function deleteBoardComment(id: number): Promise<void> {
  await pool.query(`DELETE FROM cd_board_comments WHERE id = $1`, [id]);
}

// ── Photos ─────────────────────────────────────────────────────────────────

export interface Photo { id: string; report_id: string; drive_file_id: string; name: string; mime: string; size: number | null; credit: string; uploaded_by_name: string | null; created_at: string }

export async function listPhotos(reportId: string): Promise<Photo[]> {
  const { rows } = await pool.query(
    `SELECT p.*, u.full_name AS uploaded_by_name FROM cd_photos p LEFT JOIN users u ON u.id = p.uploaded_by
      WHERE p.report_id = $1 ORDER BY p.created_at`, [reportId]);
  return rows as Photo[];
}

export async function getPhoto(id: string): Promise<Photo & { author_id: string } | null> {
  const { rows } = await pool.query(
    `SELECT p.*, r.author_id FROM cd_photos p JOIN cd_reports r ON r.id = p.report_id WHERE p.id = $1`, [id]);
  return rows[0] ?? null;
}

export async function addPhoto(p: { report_id: string; drive_file_id: string; name: string; mime: string; size: number | null; credit: string; uploaded_by: string }): Promise<void> {
  await pool.query(
    `INSERT INTO cd_photos (id, report_id, drive_file_id, name, mime, size, credit, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [newId("ph"), p.report_id, p.drive_file_id, p.name, p.mime, p.size, p.credit, p.uploaded_by]);
}

export async function deletePhoto(id: string): Promise<void> {
  await pool.query(`DELETE FROM cd_photos WHERE id = $1`, [id]);
}

export async function setPhotoFolder(reportId: string, folderId: string, url: string): Promise<void> {
  await pool.query(`UPDATE cd_reports SET photo_folder_id = $2, photo_folder_url = $3 WHERE id = $1`, [reportId, folderId, url]);
}

export async function setNoPhotos(reportId: string, value: boolean, actorId: string): Promise<void> {
  const { rows } = await pool.query(`UPDATE cd_reports SET no_photos = $2 WHERE id = $1 RETURNING lead_id`, [reportId, value]);
  await logActivity({ lead_id: rows[0]?.lead_id ?? null, report_id: reportId, actor_id: actorId, action: value ? "no_photos" : "photos_needed" });
}

// ── Activity ───────────────────────────────────────────────────────────────

const ACTIVITY_SQL = `INSERT INTO cd_activity (lead_id, report_id, actor_id, action, detail) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id`;
function activityRow(a: { lead_id?: string | null; report_id?: string | null; actor_id: string | null; action: string; detail?: Record<string, unknown> }): unknown[] {
  return [a.lead_id ?? null, a.report_id ?? null, a.actor_id, a.action, JSON.stringify(a.detail ?? {})];
}

export async function logActivity(a: { lead_id?: string | null; report_id?: string | null; actor_id: string | null; action: string; detail?: Record<string, unknown> }): Promise<void> {
  await pool.query(ACTIVITY_SQL, activityRow(a));
}

export async function listActivity(f: { lead_id?: string; report_id?: string }): Promise<Array<{ id: number; action: string; detail: Record<string, unknown>; at: string; actor_name: string | null; report_id: string | null }>> {
  const where = f.report_id ? `a.report_id = $1` : `a.lead_id = $1`;
  const { rows } = await pool.query(
    `SELECT a.id, a.action, a.detail, a.at, a.report_id, u.full_name AS actor_name
       FROM cd_activity a LEFT JOIN users u ON u.id = a.actor_id WHERE ${where} ORDER BY a.at DESC LIMIT 200`,
    [f.report_id ?? f.lead_id]);
  return rows;
}

// ── Notifications ──────────────────────────────────────────────────────────

/** Adds a notification; with a dedupe key, only the first one is kept. Returns whether it was new. */
export async function addNotification(n: { user_id: string; kind: string; title: string; body?: string; link?: string; dedupe_key?: string | null }): Promise<boolean> {
  const { rowCount } = await pool.query(
    `INSERT INTO cd_notifications (user_id, kind, title, body, link, dedupe_key) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [n.user_id, n.kind, n.title, n.body ?? "", n.link ?? "", n.dedupe_key ?? null]);
  return (rowCount ?? 0) > 0;
}

export async function listNotifications(userId: string): Promise<{ items: Array<{ id: number; kind: string; title: string; body: string; link: string; read_at: string | null; created_at: string }>; unread: number }> {
  const { rows } = await pool.query(
    `SELECT id, kind, title, body, link, read_at, created_at FROM cd_notifications
      WHERE user_id = $1 ORDER BY created_at DESC LIMIT 60`, [userId]);
  const unread = Number((await pool.query(`SELECT COUNT(*) FROM cd_notifications WHERE user_id = $1 AND read_at IS NULL`, [userId])).rows[0].count);
  return { items: rows, unread };
}

export async function markNotificationsRead(userId: string, ids: number[] | "all"): Promise<void> {
  if (ids === "all") await pool.query(`UPDATE cd_notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL`, [userId]);
  else if (ids.length) await pool.query(`UPDATE cd_notifications SET read_at = NOW() WHERE user_id = $1 AND id = ANY($2)`, [userId, ids]);
}

// ── Accountability ─────────────────────────────────────────────────────────

export async function statRows(sinceIso: string): Promise<Array<{
  author_id: string; author_name: string; due_at: string; submitted_at: string | null; first_submitted_at: string | null;
  status: ReportStatus; sent_back_count: number; session_end: string;
}>> {
  const { rows } = await pool.query(
    `SELECT r.author_id, u.full_name AS author_name, r.due_at, r.submitted_at, r.first_submitted_at, r.status,
            r.sent_back_count, COALESCE(a.slot_end, l.ends_at, l.starts_at) AS session_end
       FROM cd_reports r JOIN cd_leads l ON l.id = r.lead_id JOIN cd_assignments a ON a.id = r.assignment_id
       JOIN users u ON u.id = r.author_id
      WHERE l.starts_at >= $1 AND l.status <> 'dropped'`, [sinceIso]);
  return rows;
}

/** Open reports whose deadline is within a day (or past) — the reminder sweep's input. */
export async function reportsNearDeadline(withinHours: number): Promise<Array<{
  id: string; author_id: string; author_name: string; author_email: string; due_at: string; lead_title: string; status: ReportStatus;
}>> {
  const { rows } = await pool.query(
    `SELECT r.id, r.author_id, u.full_name AS author_name, u.email AS author_email, r.due_at, l.title AS lead_title, r.status
       FROM cd_reports r JOIN cd_leads l ON l.id = r.lead_id JOIN users u ON u.id = r.author_id
      WHERE r.status IN ('draft','changes_requested') AND l.status <> 'dropped'
        AND r.due_at < NOW() + make_interval(hours => $1)
        AND COALESCE(u.status, 'active') = 'active'`, [withinHours]);
  return rows;
}
