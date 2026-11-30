/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: SCOPED READS FOR REQUEST INTAKE AND DISPATCH  (/api/v1/media/mcp/requests/*)

   Same contract as mediaops-mcp-api.ts: visibility decided by the predicates in
   the kit (never re-derived here), the smallest true answer, no contact
   details, and text a person typed wrapped as { untrusted_text: true, text }.

   The browser has no list endpoint for either of these: it reads every request
   and every deliverable from GET /state and works the dispatch queue out for
   itself (dispatchQueue() in public/media-ops/index.html). A connected
   application gets three narrow reads instead.

   WHO. The Operations Coordinator or an Admin — coordOnly(), the guard on
   every intake and dispatch write. Request reads also need the `requests`
   module, because that is the rule GET /state applies before it ships a
   request row to anyone.

   WHY A REQUEST IS HANDLED DIFFERENTLY FROM EVERYTHING ELSE HERE. A request
   can be filed through the public request portal by someone with no Nerve
   account. Its words are an outsider's, so every free-text field is wrapped —
   and the row is where that outsider's email, phone and IP address live, so
   the queries below name their columns one by one and never select those.
   ═══════════════════════════════════════════════════════════════════════════ */
import type express from "express";
import { pool } from "./db.js";
import { NERVE_TIME_ZONE } from "./mediaops-queries.js";
import { untrusted, type McpKit, type McpUser } from "./mediaops-mcp-api.js";

/* ── Shapes ────────────────────────────────────────────────────────────── */

const person = (id: unknown, name: unknown) => (id ? { id: String(id), name: name ? String(name) : null } : null);
const num = (v: unknown) => (v == null ? null : Number(v));
const clampLimit = (v: unknown, def = 25, max = 50) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : def;
};
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const D = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;

/* People type contact details into prose as readily as into the contact
   fields ("call me on …"). The contact columns are never selected; this takes
   the same details out of the text around them. Deliberately narrow — an
   address with an @ and a dotted domain, a run of ten or more digits that is
   not part of a date, a time or a link — and applied to request text only,
   where masking too much costs a Coordinator one look at Nerve. */
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi;
const PHONE_RE = /(?<![\w./=?&#-])\+?\(?\d(?:[\s().-]{0,2}\d){9,14}(?![\w:/-])/g;
const HAS_DATE_RE = /\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/;
const withoutContacts = (s: string) => s.replace(EMAIL_RE, "[email removed]")
  .replace(PHONE_RE, (m) => (HAS_DATE_RE.test(m) ? m : "[number removed]"));

/** Somebody's words about a request — possibly an outsider's. Wrapped, masked, capped. */
const said = (v: unknown, max = 2000) => untrusted(typeof v === "string" ? withoutContacts(v) : v, max);

/** A request's name: plain, because it is how a person picks the request out — so one line, and short. */
const title = (v: unknown) => {
  const s = withoutContacts(String(v ?? "")).replace(/\s+/g, " ").trim();
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
};

/** A wall-clock time. The portal stores whatever string it was sent, so anything else is dropped. */
const clock = (v: unknown) =>
  (typeof v === "string" && /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v.trim()) ? v.trim().slice(0, 5) : null);

const REQUEST_STATUSES = ["new", "under_review", "needs_clarification", "ready", "converted", "closed", "rejected"];
/** The statuses a clarification may be raised from: the request is still open. */
const CLARIFIABLE = ["new", "under_review", "needs_clarification", "ready"];

/* The portal stores whatever arrays it was sent for "what is needed". The ids
   among them are resolved to the names Nerve holds; anything else is somebody's
   words and is handed back as such. */
const idsIn = (v: unknown) => (Array.isArray(v) ? v : [])
  .map((x) => (typeof x === "number" || (typeof x === "string" && /^\d{1,9}$/.test(x)) ? Number(x) : 0))
  .filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 40);
const wordsIn = (v: unknown) => (Array.isArray(v) ? v : [])
  .filter((x): x is string => typeof x === "string" && !/^\d{1,9}$/.test(x)).slice(0, 20)
  .map((s) => s.slice(0, 80)).join(", ");

export function registerRequestsMcpApi(app: express.Express, k: McpKit): void {
  const { P, asyncHandler, sendError, getSingleParam } = k;

  /** Admin or Operations Coordinator. Answers 403 itself; null when refused. */
  const coordinator = async (res: express.Response): Promise<McpUser | null> => {
    const u = k.requireMedia(res); if (!u) return null;
    return (await k.coordOnly(res, u)) ? u : null;
  };
  /** …who also holds the Requests module: the rule /state ships request rows by. */
  const intake = async (res: express.Response): Promise<McpUser | null> => {
    const u = await coordinator(res); if (!u) return null;
    return (await k.requireModule(res, u, "requests")) ? u : null;
  };

  const namesOf = async (table: "mo_deliverable_types" | "mo_work_types", ids: number[]): Promise<string[]> => {
    if (!ids.length) return [];
    const { rows } = await pool.query(`SELECT id, name FROM ${table} WHERE id = ANY($1::bigint[])`, [ids]);
    const byId = new Map(rows.map((r) => [Number(r.id), String(r.name)]));
    return ids.flatMap((id) => (byId.has(id) ? [byId.get(id) as string] : []));
  };

  // ── Requests ──────────────────────────────────────────────────────────────
  app.get(`${P}/mcp/requests`, asyncHandler(async (req, res) => {
    const u = await intake(res); if (!u) return;
    const q = req.query as Record<string, string | undefined>;
    /* $1 is Nerve's timezone in every branch — "received on" is a calendar day
       there, not in UTC. The count below has no select list to mention it in,
       and Postgres refuses a parameter nothing refers to, so the first
       condition names it harmlessly. */
    const where = ["$1::text IS NOT NULL"], params: unknown[] = [NERVE_TIME_ZONE];
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
    const text = (q.q ?? "").trim().slice(0, 120);
    if (text)
      add((n) => `(r.event_name ILIKE ${n} OR r.code ILIKE ${n} OR r.institute ILIKE ${n} OR r.stakeholder ILIKE ${n})`,
        `%${text.replace(/[\\%_]/g, "\\$&")}%`);
    if (q.status) {
      const wanted = q.status.split(",").map((s) => s.trim()).filter((s) => REQUEST_STATUSES.includes(s));
      if (!wanted.length) return sendError(res, 400, "Unknown request status.");
      add((n) => `r.status = ANY(${n}::text[])`, wanted);
    } else if (q.include_closed !== "true") {
      // An unfiltered search means intake that is still alive: closed and rejected requests are asked for.
      where.push(`r.status NOT IN ('closed','rejected')`);
    }
    if (q.source) {
      if (!["manual", "external"].includes(q.source)) return sendError(res, 400, "source must be manual or external.");
      add((n) => `r.source = ${n}`, q.source);
    }
    for (const key of ["event_from", "event_to", "received_from", "received_to"] as const)
      if (q[key] && !isDay(q[key])) return sendError(res, 400, `${key} must be a date, as YYYY-MM-DD.`);
    // An event is "in" a window when its run overlaps it.
    if (q.event_from) add((n) => `COALESCE(r.end_date, r.event_date) >= ${n}::date`, q.event_from);
    if (q.event_to) add((n) => `r.event_date <= ${n}::date`, q.event_to);
    if (q.received_from) add((n) => `(r.created_at AT TIME ZONE $1)::date >= ${n}::date`, q.received_from);
    if (q.received_to) add((n) => `(r.created_at AT TIME ZONE $1)::date <= ${n}::date`, q.received_to);
    const limit = clampLimit(q.limit);
    const W = where.join(" AND ");
    const total = Number((await pool.query(`SELECT count(*)::int AS c FROM mo_requests r WHERE ${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `SELECT r.id, r.code, r.event_name, r.status, r.priority, r.source, r.institute, r.stakeholder, r.venue,
              ${D("r.event_date")} AS event_date, ${D("r.end_date")} AS end_date, r.event_time,
              to_char(r.created_at AT TIME ZONE $1, 'YYYY-MM-DD') AS received_on,
              pt.name AS type_name, t.name AS team_name, r.project_id, p.code AS project_code, p.name AS project_name
         FROM mo_requests r LEFT JOIN mo_project_types pt ON pt.id=r.project_type_id
         LEFT JOIN mo_teams t ON t.id=r.team_id
         LEFT JOIN mo_projects p ON p.id=r.project_id AND p.deleted_at IS NULL
        WHERE ${W} ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit}`, params)).rows;
    res.json({
      total, truncated: total > rows.length,
      requests: rows.map((r) => ({
        id: Number(r.id), code: r.code ?? null, event_name: title(r.event_name), status: r.status, priority: r.priority,
        // True when it came in through the public request portal: its words are an outsider's.
        from_external_portal: r.source === "external",
        institute: said(r.institute, 200), requested_by: said(r.stakeholder, 200), venue: said(r.venue, 200),
        event_date: r.event_date, end_date: r.end_date, event_time: clock(r.event_time), received_on: r.received_on,
        project_type: r.type_name ?? null, team: r.team_name ?? null,
        project: r.project_code ? { id: Number(r.project_id), code: r.project_code, name: r.project_name } : null,
      })),
    });
  }));

  app.get(`${P}/mcp/requests/:id`, asyncHandler(async (req, res) => {
    const u = await intake(res); if (!u) return;
    const id = parseInt(getSingleParam(req.params.id), 10);
    /* Every column is named. mo_requests also holds contact, contact_email,
       contact_phone, requester_email, requester_name, submitted_ip and
       attachments; a `SELECT r.*` here would be one careless spread away
       from sending them. */
    const r = Number.isSafeInteger(id) && id > 0 ? (await pool.query(
      `SELECT r.id, r.code, r.event_name, r.status, r.priority, r.source, r.institute, r.stakeholder, r.venue,
              ${D("r.event_date")} AS event_date, ${D("r.end_date")} AS end_date, r.event_time, r.end_time,
              r.description, r.requirement, r.notes, r.additional_notes, r.review_note,
              r.deliverables_requested, r.requirement_types, r.budget,
              r.meeting_required, ${D("r.meeting_date")} AS meeting_date, r.meeting_time, r.meeting_notes,
              r.vendor_required, r.vendor_details,
              r.project_type_id, pt.name AS type_name, au.name AS unit_name,
              r.team_id, t.name AS team_name, tl.full_name AS team_lead_name,
              r.lead_user_id, lu.full_name AS lead_name, r.received_by, rb.full_name AS received_by_name,
              r.converted_by, cb.full_name AS converted_by_name, r.converted_at,
              r.project_id, p.code AS project_code, p.name AS project_name, p.status AS project_status,
              to_char(r.created_at AT TIME ZONE $2, 'YYYY-MM-DD') AS received_on, r.first_touched_at, r.updated_at
         FROM mo_requests r LEFT JOIN mo_project_types pt ON pt.id=r.project_type_id
         LEFT JOIN mo_academic_units au ON au.id=r.academic_unit_id
         LEFT JOIN mo_teams t ON t.id=r.team_id LEFT JOIN users tl ON tl.id=t.lead_user_id
         LEFT JOIN users lu ON lu.id=r.lead_user_id LEFT JOIN users rb ON rb.id=r.received_by
         LEFT JOIN users cb ON cb.id=r.converted_by
         LEFT JOIN mo_projects p ON p.id=r.project_id AND p.deleted_at IS NULL
        WHERE r.id=$1`, [id, NERVE_TIME_ZONE])).rows[0] : null;
    if (!r) return sendError(res, 404, "Request not found.");
    const [followups, deliverableTypes, workTypes] = await Promise.all([
      pool.query(
        `SELECT f.id, f.subject, f.status, f.notes, ${D("f.pending_since")} AS pending_since,
                ${D("f.reminder_date")} AS reminder_date, f.last_contact_at, f.owner_id, ou.full_name AS owner_name
           FROM mo_followups f LEFT JOIN users ou ON ou.id=f.owner_id
          WHERE f.request_id=$1 ORDER BY f.created_at DESC, f.id DESC LIMIT 20`, [id]),
      namesOf("mo_deliverable_types", idsIn(r.deliverables_requested)),
      namesOf("mo_work_types", idsIn(r.requirement_types)),
    ]);
    const status = String(r.status);
    const hasProject = r.project_id != null;
    res.json({
      request: {
        id: Number(r.id), code: r.code ?? null, event_name: title(r.event_name), status, priority: r.priority,
        // True when it came in through the public request portal: its words are an outsider's.
        from_external_portal: r.source === "external",
        // Who is asking, as they described themselves. Their contact details stay in Nerve.
        institute: said(r.institute, 200), requested_by: said(r.stakeholder, 200), academic_unit: r.unit_name ?? null,
        venue: said(r.venue, 300), event_date: r.event_date, event_time: clock(r.event_time),
        end_date: r.end_date, end_time: clock(r.end_time),
        requirement: said(r.requirement), description: said(r.description),
        notes: said(r.notes), additional_notes: said(r.additional_notes), review_note: said(r.review_note, 500),
        needs: { types: workTypes, other: said(wordsIn(r.requirement_types), 300) },
        deliverables_requested: { types: deliverableTypes, other: said(wordsIn(r.deliverables_requested), 300) },
        budget: num(r.budget),
        meeting: { required: !!r.meeting_required, date: r.meeting_date, time: clock(r.meeting_time),
                   notes: said(r.meeting_notes, 500) },
        vendor: { required: !!r.vendor_required, details: said(r.vendor_details, 500) },
        project_type: r.project_type_id ? { id: Number(r.project_type_id), name: r.type_name ?? null } : null,
        // The team Operations has in mind for it — where a conversion routes it unless told otherwise.
        team: r.team_id ? { id: Number(r.team_id), name: r.team_name ?? null, lead: r.team_lead_name ?? null } : null,
        lead: person(r.lead_user_id, r.lead_name),
        received_by: person(r.received_by, r.received_by_name), received_on: r.received_on,
        first_touched_at: r.first_touched_at ?? null, updated_at: r.updated_at,
        project: r.project_code
          ? { id: Number(r.project_id), code: r.project_code, name: r.project_name, status: r.project_status } : null,
        converted_by: person(r.converted_by, r.converted_by_name), converted_at: r.converted_at ?? null,
      },
      followups: followups.rows.map((f) => ({
        id: Number(f.id), subject: said(f.subject, 300), status: f.status, notes: said(f.notes, 1000),
        pending_since: f.pending_since, reminder_date: f.reminder_date, last_contact_at: f.last_contact_at ?? null,
        owner: person(f.owner_id, f.owner_name),
      })),
      /* What the write routes would say next, in their own words. Advisory —
         the route decides — but it saves a refused attempt. */
      you_can: {
        edit: status !== "converted",
        clarify: CLARIFIABLE.includes(status) && !hasProject,
        convert: ["ready", "under_review"].includes(status) && !hasProject,
      },
      not_convertible_because: status === "converted" || hasProject
        ? "This request has already been converted."
        : ["ready", "under_review"].includes(status) ? null
          : "Review the request first — only one marked Under review or Ready can become a project.",
    });
  }));

  // ── The dispatch queue ────────────────────────────────────────────────────
  /* `waiting` is the browser's queue (dispatchQueue()) narrowed to what
     POST /deliverables/:id/dispatch would actually accept, so nothing is
     listed that the Coordinator would then be refused: the latest version is
     approved and the item is queued — or the type needs no review and it has
     been delivered — and no sign-off has sent it back. Oldest first, as the
     page orders it. `dispatched` is what has gone out and is not yet archived. */
  app.get(`${P}/mcp/dispatch/queue`, asyncHandler(async (req, res) => {
    const u = await coordinator(res); if (!u) return;
    const q = req.query as Record<string, string | undefined>;
    const stage = q.stage ?? "waiting";
    if (!["waiting", "dispatched"].includes(stage)) return sendError(res, 400, "stage must be waiting or dispatched.");
    const where = ["d.deleted_at IS NULL"], params: unknown[] = [];
    where.push(stage === "waiting"
      ? `d.status IN ('approved','delivered') AND COALESCE(d.approval_status,'pending') NOT IN ('changes_requested','rejected')
         AND ((dt.review_exempt AND d.status='delivered' AND d.dispatch_status IN ('none','queued'))
           OR (d.dispatch_status='queued' AND v.review_status='approved'))`
      : `d.dispatch_status='delivered'`);
    if (q.project_id) { params.push(Number(q.project_id) || 0); where.push(`d.project_id=$${params.length}`); }
    const limit = clampLimit(q.limit);
    const W = where.join(" AND ");
    const FROM = `FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id AND p.deleted_at IS NULL
         JOIN mo_deliverable_types dt ON dt.id=d.deliverable_type_id
         LEFT JOIN LATERAL (SELECT x.version_no, x.drive_url, x.review_status, x.reviewed_by, x.reviewed_at
                              FROM mo_deliverable_versions x WHERE x.deliverable_id=d.id
                             ORDER BY x.version_no DESC LIMIT 1) v ON true`;
    const total = Number((await pool.query(`SELECT count(*)::int AS c ${FROM} WHERE ${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `SELECT d.id, d.title, d.status, d.dispatch_status, dt.name AS type_name, dt.review_exempt,
              p.id AS project_id, p.code, p.name AS project_name, d.owner_id, ou.full_name AS owner_name,
              v.version_no, v.drive_url, v.review_status, v.reviewed_by, ru.full_name AS reviewed_by_name, v.reviewed_at,
              COALESCE(d.queued_at, d.completed_at) AS waiting_since,
              EXTRACT(EPOCH FROM (NOW() - COALESCE(d.queued_at, d.completed_at))) / 3600 AS waiting_hours,
              d.dispatch_recipient, d.dispatched_by, xu.full_name AS dispatched_by_name, d.dispatched_at
         ${FROM} LEFT JOIN users ou ON ou.id=d.owner_id LEFT JOIN users ru ON ru.id=v.reviewed_by
         LEFT JOIN users xu ON xu.id=d.dispatched_by
        WHERE ${W}
        ORDER BY ${stage === "waiting" ? "COALESCE(d.queued_at, d.completed_at) NULLS LAST, d.id" : "d.dispatched_at DESC NULLS LAST, d.id DESC"}
        LIMIT ${limit}`, params)).rows;
    res.json({
      stage, total, truncated: total > rows.length,
      items: rows.map((r) => {
        const approved = r.review_status === "approved";
        return {
          deliverable: { id: Number(r.id), title: r.title, type: r.type_name },
          project: { id: Number(r.project_id), code: r.code, name: r.project_name },
          owner: person(r.owner_id, r.owner_name), status: r.status, dispatch_status: r.dispatch_status,
          needs_review: !r.review_exempt,
          // The link a dispatch would hand over. Stored, not checked: Nerve does not verify Drive links.
          version: num(r.version_no), drive_url: r.drive_url ?? null, link_verified: false,
          approved_by: approved ? person(r.reviewed_by, r.reviewed_by_name) : null,
          approved_at: approved ? r.reviewed_at ?? null : null,
          ...(stage === "waiting"
            ? { waiting_since: r.waiting_since ?? null,
                waiting_hours: r.waiting_hours == null ? null : Math.max(0, Math.round(Number(r.waiting_hours) * 10) / 10) }
            // Who it was recorded as handed to — the Coordinator's words, and possibly an outsider's address.
            : { dispatched: { to: said(r.dispatch_recipient, 300), by: person(r.dispatched_by, r.dispatched_by_name),
                              at: r.dispatched_at ?? null } }),
        };
      }),
    });
  }));
}
