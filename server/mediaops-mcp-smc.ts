/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: SCOPED READS FOR SMC  (/api/v1/media/mcp/smc/*)

   Same contract as mediaops-mcp-api.ts: visibility decided by the predicates in
   the kit (never re-derived here), the smallest true answer, no contact
   details, and text a person typed wrapped as { untrusted_text: true, text }.

   WHY THESE EXIST. The browser's SMC reads were written for a page Nerve
   renders itself, and none of them is fit to hand to a model:

     GET /smc/my-day             the member's whole profile row, phone included
     GET /smc/members            every member's email address and phone number
     GET /smc/assignments        up to 300 rows, every note and link in the clear
     GET /smc/assignable-events  a picker's payload, dates as timestamps,
                                 soft-deleted events included

   So none of those is on the allow-list, and a connected application reads
   SMC through the five routes below instead. Two things they hold to:

     · an SMC member reads their OWN assignments and nothing else — somebody
       else's assignment answers exactly as one that does not exist;
     · the management reads are for an SMC manager (requireSmcManager — Admin,
       the smc module, or the smc_manager duty), as the browser's are.

   These only read. Every SMC change still goes through the route the browser
   uses, with that route's own guards.
   ═══════════════════════════════════════════════════════════════════════════ */
import type express from "express";
import { pool } from "./db.js";
import { untrusted, type McpKit, type McpUser } from "./mediaops-mcp-api.js";

type Row = Record<string, unknown>;

const person = (id: unknown, name: unknown) => (id ? { id: String(id), name: name ? String(name) : null } : null);
const clampLimit = (v: unknown, def = 25, max = 50) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : def;
};
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const D = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;
const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
/** An id that is safe to hand to a BIGINT column, or 0 (which matches nothing). */
const idOf = (v: unknown) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };

const SMC_STATUSES = ["assigned", "accepted", "in_progress", "submitted", "reviewed", "revision_required", "cancelled"];

/* "Missed" exactly as GET /smc/overview counts it — past its submission
   deadline and still unsubmitted — so a list filtered on it and the number on
   the dashboard are the same assignments. */
const MISSED = `(a.smc_status IN ('assigned','accepted','in_progress')
                 AND a.submission_deadline IS NOT NULL AND a.submission_deadline < NOW())`;

/* The browser's SMC_SELECT (mediaops-api.ts), join for join, so a connected
   application and the page can never disagree about what an assignment is.
   Event facts are read from the project, never copied; the calendar date goes
   out as text, because a DATE through the driver moves a day east of Greenwich. */
const SELECT = `
  SELECT a.id, a.title, a.priority, ${D("a.start_date")} AS start_date, a.start_time, a.end_time, a.venue,
         a.coverage_requirements, a.deliverables_required, a.notes, a.submission_deadline,
         COALESCE(a.smc_status,'assigned') AS smc_status, ${MISSED} AS missed,
         a.accepted_at, a.started_at, a.cancelled_at, a.cancel_reason,
         a.escalated_at, a.escalation_reason, a.escalation_status,
         a.assigned_by, ab.full_name AS assigned_by_name,
         a.project_id, p.code AS event_code, p.name AS event_name, p.event_level,
         un.id AS unit_id, un.name AS institute,
         au.user_id AS member_id, mu.full_name AS member_name,
         s.id AS submission_id, s.attempt, s.drive_url, s.photos_url, s.media_library_url, s.reference_url,
         s.note AS submission_note, s.photo_count, s.video_count, s.submitted_at, s.review_status,
         s.review_feedback, s.reviewed_at, s.reviewed_by, rv.full_name AS reviewed_by_name`;
const FROM = `
    FROM mo_assignments a
    LEFT JOIN mo_projects p          ON p.id = a.project_id
    LEFT JOIN mo_academic_units un   ON un.id = COALESCE(a.academic_unit_id, p.academic_unit_id)
    LEFT JOIN users ab               ON ab.id = a.assigned_by
    LEFT JOIN mo_assignment_users au ON au.assignment_id = a.id
    LEFT JOIN users mu               ON mu.id = au.user_id
    LEFT JOIN LATERAL (
      SELECT * FROM mo_smc_submissions WHERE assignment_id = a.id ORDER BY attempt DESC LIMIT 1) s ON true
    LEFT JOIN users rv               ON rv.id = s.reviewed_by
   WHERE a.is_smc = true`;

/** One line of a list: enough to recognise an assignment and see where it stands. */
const brief = (r: Row) => ({
  id: Number(r.id), title: r.title, status: r.smc_status, priority: r.priority,
  event: r.project_id
    ? { id: Number(r.project_id), code: r.event_code ?? null, name: r.event_name ?? null, level: r.event_level ?? null }
    : null,
  institute: r.unit_id ? { id: Number(r.unit_id), name: r.institute } : null,
  member: person(r.member_id, r.member_name),
  date: r.start_date ?? null, start_time: r.start_time ?? null, end_time: r.end_time ?? null, venue: r.venue ?? null,
  submission_deadline: r.submission_deadline ?? null, missed: !!r.missed, escalated: !!r.escalated_at,
  submission: r.submission_id
    ? { attempt: Number(r.attempt), submitted_at: r.submitted_at, review_status: r.review_status }
    : null,
});

/** The whole assignment: the brief, and the newest submission with its verdict. */
const full = (r: Row) => ({
  ...brief(r),
  assigned_by: person(r.assigned_by, r.assigned_by_name),
  coverage_requirements: untrusted(r.coverage_requirements), deliverables_required: untrusted(r.deliverables_required),
  instructions: untrusted(r.notes),
  accepted_at: r.accepted_at ?? null, started_at: r.started_at ?? null,
  cancelled: r.smc_status === "cancelled" ? { at: r.cancelled_at ?? null, reason: untrusted(r.cancel_reason, 500) } : null,
  escalation: r.escalated_at
    ? { at: r.escalated_at, status: r.escalation_status ?? null, reason: untrusted(r.escalation_reason, 500) }
    : null,
  submission: r.submission_id ? {
    attempt: Number(r.attempt), submitted_at: r.submitted_at,
    /* Links and a note a student typed. The links are stored as given —
       Nerve does not open or check them — and are somebody's words just as
       the note is, so they are marked the same way. */
    links: { drive: untrusted(r.drive_url, 600), photos: untrusted(r.photos_url, 600),
             media_library: untrusted(r.media_library_url, 600), reference: untrusted(r.reference_url, 600) },
    links_verified: false,
    note: untrusted(r.submission_note),
    photo_count: Number(r.photo_count ?? 0), video_count: Number(r.video_count ?? 0),
    review_status: r.review_status, reviewed_by: person(r.reviewed_by, r.reviewed_by_name),
    reviewed_at: r.reviewed_at ?? null, feedback: untrusted(r.review_feedback),
  } : null,
});

/* smcTransition(), as the member routes apply it: what the assignee may do
   next from each state. Advisory — the route decides — but it saves a refused
   attempt, and a cancelled or finished assignment offers nothing. */
const MEMBER_NEXT: Record<string, string[]> = {
  assigned: ["accept"], accepted: ["start", "submit"], in_progress: ["submit"], revision_required: ["submit"],
};
const memberCan = (status: unknown, mine: boolean) => {
  const next = mine ? (MEMBER_NEXT[String(status)] ?? []) : [];
  return { accept: next.includes("accept"), start: next.includes("start"), submit: next.includes("submit") };
};

export function registerSmcMcpApi(app: express.Express, k: McpKit): void {
  const { P, asyncHandler, sendError, getSingleParam } = k;
  const me = (res: express.Response) => res.locals.currentUser as McpUser;

  // ── The member's own coverage ─────────────────────────────────────────────
  /* GET /smc/my-day, without the profile row's phone number. Scoped by the
     join on the caller's own id, exactly as that route is: there is no
     parameter that names another member. Open work by default — what was
     reviewed or cancelled is history, and is asked for. */
  app.get(`${P}/mcp/smc/my-day`, asyncHandler(async (req, res) => {
    const u = me(res);
    if (!(await k.isSmcMember(u))) return sendError(res, 403, "SMC access only.");
    const q = req.query as Record<string, string | undefined>;
    const today = k.nerveToday();
    let where = ` AND au.user_id = $1`;
    if (q.include_closed !== "true") where += ` AND COALESCE(a.smc_status,'assigned') NOT IN ('reviewed','cancelled')`;
    const limit = clampLimit(q.limit);
    const total = Number((await pool.query(`SELECT count(*)::int AS c ${FROM}${where}`, [u.id])).rows[0].c);
    // Most urgent first, as the page orders it: sent back, then today, then overdue, then upcoming.
    const rows = (await pool.query(
      `${SELECT} ${FROM}${where}
        ORDER BY CASE WHEN a.smc_status = 'revision_required' THEN 0
                      WHEN a.start_date = $2::date THEN 1
                      WHEN a.start_date < $2::date AND COALESCE(a.smc_status,'assigned') NOT IN ('reviewed','cancelled') THEN 2
                      ELSE 3 END,
                 a.start_date, a.start_time NULLS LAST, a.id
        LIMIT ${limit}`, [u.id, today])).rows;
    const prof = (await pool.query(
      `SELECT pr.designation, un.id AS unit_id, un.name AS institute
         FROM mo_smc_profiles pr LEFT JOIN mo_academic_units un ON un.id = pr.academic_unit_id
        WHERE pr.user_id = $1`, [u.id])).rows[0];
    res.json({
      as_of: today,
      profile: { designation: prof?.designation || null,
                 institute: prof?.unit_id ? { id: Number(prof.unit_id), name: prof.institute } : null },
      total, truncated: total > rows.length,
      assignments: rows.map((r) => ({ ...full(r), you_can: memberCan(r.smc_status, true) })),
    });
  }));

  // ── One assignment ────────────────────────────────────────────────────────
  /* For the member it belongs to, or an SMC manager. Not there and not yours
     answer alike, in that order: the row is read only to be shaped, never to
     decide what the refusal says. (The member write routes tell the two apart
     — 403 "not yours" against 404 — which is why a tool reads here first.) */
  app.get(`${P}/mcp/smc/assignments/:id`, asyncHandler(async (req, res) => {
    const u = me(res);
    const [manager, member] = await Promise.all([k.isSmcManager(u), k.isSmcMember(u)]);
    if (!manager && !member) return sendError(res, 403, "SMC access only.");
    const id = idOf(getSingleParam(req.params.id));
    const r = id ? (await pool.query(`${SELECT} ${FROM} AND a.id = $1 LIMIT 1`, [id])).rows[0] as Row | undefined : undefined;
    const mine = !!r && member && String(r.member_id ?? "") === u.id;
    if (!r || !(manager || mine)) return sendError(res, 404, "That assignment could not be found.");
    res.json({ assignment: full(r), is_mine: mine, you_manage: manager, you_can: memberCan(r.smc_status, mine) });
  }));

  // ── Management: the coverage list ─────────────────────────────────────────
  /* GET /smc/assignments with its filters, capped, and without the notes.
     Cancelled assignments are left out unless asked for by status, as they are
     left out of every count on the overview. */
  app.get(`${P}/mcp/smc/assignments`, asyncHandler(async (req, res) => {
    if (!(await k.requireSmcManager(res))) return;
    const q = req.query as Record<string, string | undefined>;
    const where: string[] = [], params: unknown[] = [];
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
    if (q.status === "missed") where.push(MISSED);
    else if (q.status) {
      if (!SMC_STATUSES.includes(q.status)) return sendError(res, 400, "Unknown SMC assignment status.");
      add((n) => `COALESCE(a.smc_status,'assigned') = ${n}`, q.status);
    } else where.push(`COALESCE(a.smc_status,'assigned') <> 'cancelled'`);
    if (q.member_id) add((n) => `au.user_id = ${n}`, String(q.member_id));
    if (q.institute_id) add((n) => `COALESCE(a.academic_unit_id, p.academic_unit_id) = ${n}`, idOf(q.institute_id));
    if (q.event_id) add((n) => `a.project_id = ${n}`, idOf(q.event_id));
    for (const key of ["from", "to"] as const)
      if (q[key] && !isDay(q[key])) return sendError(res, 400, `${key} must be a date, as YYYY-MM-DD.`);
    if (q.from) add((n) => `a.start_date >= ${n}::date`, q.from);
    if (q.to) add((n) => `a.start_date <= ${n}::date`, q.to);
    const text = (q.q ?? "").trim().slice(0, 120);
    if (text) add((n) => `(a.title ILIKE ${n} OR p.name ILIKE ${n} OR mu.full_name ILIKE ${n})`, like(text));
    const W = ` AND ${where.join(" AND ")}`;
    const limit = clampLimit(q.limit);
    const total = Number((await pool.query(`SELECT count(*)::int AS c ${FROM}${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `${SELECT} ${FROM}${W} ORDER BY a.start_date DESC NULLS LAST, a.start_time NULLS LAST, a.id DESC LIMIT ${limit}`,
      params)).rows;
    res.json({ total, truncated: total > rows.length, assignments: rows.map(brief) });
  }));

  // ── Management: who is on the network ─────────────────────────────────────
  /* GET /smc/members carries each member's email address and phone number for
     the page that edits them. This is who they are and where they cover —
     enough to choose someone, and nothing that reaches them outside Nerve. */
  app.get(`${P}/mcp/smc/members`, asyncHandler(async (req, res) => {
    if (!(await k.requireSmcManager(res))) return;
    const q = req.query as Record<string, string | undefined>;
    const where: string[] = ["true"], params: unknown[] = [];
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
    // A deactivated member keeps their history but takes no new work; they are listed only when asked for.
    if (q.include_inactive !== "true") where.push(`pr.is_active`);
    if (q.id) add((n) => `pr.user_id = ${n}`, String(q.id));
    if (q.institute_id) add((n) => `pr.academic_unit_id = ${n}`, idOf(q.institute_id));
    const text = (q.q ?? "").trim().slice(0, 80);
    if (text) add((n) => `(u.full_name ILIKE ${n} OR pr.designation ILIKE ${n} OR un.name ILIKE ${n})`, like(text));
    const W = where.join(" AND ");
    const FROM_MEMBERS = `FROM mo_smc_profiles pr JOIN users u ON u.id = pr.user_id
                          LEFT JOIN mo_academic_units un ON un.id = pr.academic_unit_id`;
    const limit = clampLimit(q.limit);
    const total = Number((await pool.query(`SELECT count(*)::int AS c ${FROM_MEMBERS} WHERE ${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `SELECT u.id, u.full_name, pr.designation, pr.is_active, un.id AS unit_id, un.name AS institute
         ${FROM_MEMBERS} WHERE ${W} ORDER BY pr.is_active DESC, u.full_name, u.id LIMIT ${limit}`, params)).rows;
    res.json({
      total, truncated: total > rows.length,
      members: rows.map((r) => ({
        id: String(r.id), name: r.full_name, designation: r.designation || null,
        institute: r.unit_id ? { id: Number(r.unit_id), name: r.institute } : null, active: !!r.is_active,
      })),
    });
  }));

  // ── Management: events that can take SMC coverage ─────────────────────────
  /* The same events GET /smc/assignable-events offers the assignment form —
     institute, major-institute and university level, still live — less the
     ones that have been deleted, which that picker does not filter out. */
  app.get(`${P}/mcp/smc/events`, asyncHandler(async (req, res) => {
    if (!(await k.requireSmcManager(res))) return;
    const q = req.query as Record<string, string | undefined>;
    const where = ["p.deleted_at IS NULL", "p.event_level IN ('institute','major_institute','university')",
                   "p.status NOT IN ('archived','cancelled','completed')"];
    const params: unknown[] = [];
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
    if (q.id) add((n) => `p.id = ${n}`, idOf(q.id));
    if (q.institute_id) add((n) => `p.academic_unit_id = ${n}`, idOf(q.institute_id));
    for (const key of ["from", "to"] as const)
      if (q[key] && !isDay(q[key])) return sendError(res, 400, `${key} must be a date, as YYYY-MM-DD.`);
    // An event is "in" a window when its run overlaps it.
    if (q.from) add((n) => `COALESCE(p.end_date, p.start_date) >= ${n}::date`, q.from);
    if (q.to) add((n) => `COALESCE(p.start_date, p.end_date) <= ${n}::date`, q.to);
    const text = (q.q ?? "").trim().slice(0, 120);
    if (text) add((n) => `(p.name ILIKE ${n} OR p.code ILIKE ${n})`, like(text));
    const W = where.join(" AND ");
    const limit = clampLimit(q.limit);
    const total = Number((await pool.query(`SELECT count(*)::int AS c FROM mo_projects p WHERE ${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `SELECT p.id, p.code, p.name, p.status, p.event_level, ${D("p.start_date")} AS start_date, ${D("p.end_date")} AS end_date,
              p.start_time, p.end_time, p.venue, un.id AS unit_id, un.name AS institute,
              (SELECT count(*) FROM mo_assignments x
                WHERE x.project_id = p.id AND x.is_smc AND COALESCE(x.smc_status,'assigned') <> 'cancelled')::int AS smc_assignments
         FROM mo_projects p LEFT JOIN mo_academic_units un ON un.id = p.academic_unit_id
        WHERE ${W} ORDER BY p.start_date DESC NULLS LAST, p.id DESC LIMIT ${limit}`, params)).rows;
    res.json({
      total, truncated: total > rows.length,
      events: rows.map((r) => ({
        id: Number(r.id), code: r.code, name: r.name, level: r.event_level, status: r.status,
        institute: r.unit_id ? { id: Number(r.unit_id), name: r.institute } : null,
        start_date: r.start_date, end_date: r.end_date, start_time: r.start_time ?? null, end_time: r.end_time ?? null,
        venue: r.venue ?? null, smc_assignments: r.smc_assignments,
      })),
    });
  }));
}
