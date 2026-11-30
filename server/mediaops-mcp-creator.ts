/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: SCOPED READS FOR THE CREATOR NETWORK  (/api/v1/media/mcp/creator/*)

   Same contract as mediaops-mcp-api.ts: visibility decided by the predicates in
   the kit (never re-derived here), the smallest true answer, no contact
   details, and text a person typed wrapped as { untrusted_text: true, text }.

   WHY THESE EXIST. The Creator Network's read tools are served by the
   assistant registry and are not rebuilt here. What the registry lacks is the
   one thing a reviewer needs in order to ACT: the submissions awaiting a
   verdict, each with the id a verdict is recorded against.

   GET /creator/submissions is the browser's review queue: every status, two
   hundred rows at a time, and each creator's note and link in the clear. It is
   not on the allow-list. Here the same queue is cut down to what is waiting,
   capped, and whatever a creator typed is marked as theirs.

   SCOPE is creatorScopeOf(), applied in SQL with the clause that route uses:
   a Creator Admin (or a Nerve Admin) reads the network, a Team Lead their own
   teams' work and their own, everyone else only their own. Out of scope and
   not there answer alike.

   NOTHING HERE READS OR WRITES POINTS, PAYOUTS OR MONEY. What an approval
   would award is the point rules' business and is deliberately not restated
   by a second implementation that could drift from the one that pays.
   ═══════════════════════════════════════════════════════════════════════════ */
import type express from "express";
import { pool } from "./db.js";
import { untrusted, type McpKit, type McpUser } from "./mediaops-mcp-api.js";

type Row = Record<string, unknown>;
type CreatorScope = Awaited<ReturnType<McpKit["creatorScopeOf"]>>;

const person = (id: unknown, name: unknown) => (id ? { id: String(id), name: name ? String(name) : null } : null);
const clampLimit = (v: unknown, def = 25, max = 50) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : def;
};
const D = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;
/** An id that is safe to hand to a BIGINT column, or 0 (which matches nothing). */
const idOf = (v: unknown) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };

/* One submission with everything that says what it is: whose, for which task,
   opportunity and event. The joins are GET /creator/submissions' own. */
const SELECT = `
  SELECT s.id, s.assignment_id, s.version_no, s.content_url, s.submission_type, s.note, s.status,
         s.submitted_by, s.submitted_at, s.reviewed_by, r.full_name AS reviewer_name, s.reviewed_at, s.review_comment,
         a.title AS task_title, ${D("a.deadline")} AS deadline, a.user_id AS creator_id,
         COALESCE(NULLIF(c.display_name,''), usr.full_name) AS creator_name,
         t.id AS team_id, t.name AS team_name, o.id AS opportunity_id, o.title AS opportunity_title,
         e.id AS event_id, e.title AS event_title, ${D("e.event_date")} AS event_date,
         (SELECT count(*) FROM mo_creator_submissions v WHERE v.assignment_id = s.assignment_id)::int AS versions`;
const FROM = `
    FROM mo_creator_submissions s
    JOIN mo_creator_assignments a   ON a.id = s.assignment_id
    JOIN users usr                  ON usr.id = a.user_id
    LEFT JOIN mo_creator_profiles c ON c.user_id = a.user_id
    LEFT JOIN mo_creator_teams t    ON t.id = a.team_id
    LEFT JOIN users r               ON r.id = s.reviewed_by
    JOIN mo_creator_opportunities o ON o.id = a.opportunity_id
    JOIN mo_creator_events e        ON e.id = o.event_id`;

/* creatorScopeOf(), as the WHERE fragment GET /creator/submissions applies.
   `a` is mo_creator_assignments. Whatever filter the caller sends is ANDed on
   after this, so it can only narrow what the scope leaves — never widen it. */
const scoped = (scope: CreatorScope, params: unknown[]): string => {
  if (scope.level === "all") return "";
  if (scope.level === "team") {
    params.push(scope.teamIds, scope.userId);
    return ` AND (a.team_id = ANY($${params.length - 1}::bigint[]) OR a.user_id = $${params.length})`;
  }
  params.push(scope.userId);
  return ` AND a.user_id = $${params.length}`;
};

const shape = (r: Row, uid: string) => ({
  id: Number(r.id), version: Number(r.version_no), status: r.status, submitted_at: r.submitted_at,
  creator: person(r.creator_id, r.creator_name), submitted_by_me: String(r.submitted_by ?? "") === uid,
  team: r.team_id ? { id: Number(r.team_id), name: r.team_name } : null,
  task: { assignment_id: Number(r.assignment_id), title: r.task_title, deadline: r.deadline ?? null },
  opportunity: { id: Number(r.opportunity_id), title: r.opportunity_title },
  event: { id: Number(r.event_id), title: r.event_title, date: r.event_date ?? null },
  /* The link, its kind and the note are the creator's own words. The link is
     stored as given — Nerve does not open or check it. */
  content_link: untrusted(r.content_url, 600), link_verified: false,
  submission_type: untrusted(r.submission_type, 60), note: untrusted(r.note),
  versions: Number(r.versions),
});

export function registerCreatorMcpApi(app: express.Express, k: McpKit): void {
  const { P, asyncHandler, sendError, getSingleParam } = k;
  const me = (res: express.Response) => res.locals.currentUser as McpUser;

  /* Who may pass a verdict: a Nerve Admin or a Creator Admin — a Team Lead
     reads their team's work but does not rule on it. The kit's
     requireCreatorReviewer() answers 403 itself, so the two facts it reads are
     read here to SAY whether a verdict is open to the caller. Saying is all
     this does: POST /creator/submissions/:id/review decides. */
  const mayReview = async (u: McpUser) => k.moRoleOf(u) === "admin" || (await k.creatorRoleOf(u)) === "creator_admin";

  /** Why this caller cannot review this version, in the review route's own words; null when they can. */
  const reviewRefusal = (r: Row, reviewer: boolean, uid: string): string | null =>
    !reviewer ? "Only a Creator Admin may review submissions."
      : r.status !== "submitted" ? `That version has already been ${String(r.status).replace("_", " ")}.`
        : String(r.submitted_by ?? "") === uid ? "A submission cannot be reviewed by the person who submitted it."
          : null;

  // ── Submissions awaiting a verdict ────────────────────────────────────────
  /* Longest-waiting first: this is a queue to work through, not a feed. One
     version per task can be waiting at a time (the database holds that), so
     every row here is that task's newest version. */
  app.get(`${P}/mcp/creator/submissions`, asyncHandler(async (req, res) => {
    const u = me(res);
    if (!(await k.requireCreatorNetwork(res, u))) return;
    const scope = await k.creatorScopeOf(u);
    const q = req.query as Record<string, string | undefined>;
    const params: unknown[] = [];
    let where = ` WHERE s.status = 'submitted'${scoped(scope, params)}`;
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where += ` AND ${sql(`$${params.length}`)}`; };
    if (q.team_id) add((n) => `a.team_id = ${n}`, idOf(q.team_id));
    if (q.creator_id) add((n) => `a.user_id = ${n}`, String(q.creator_id));
    if (q.event_id) add((n) => `e.id = ${n}`, idOf(q.event_id));
    const limit = clampLimit(q.limit);
    const total = Number((await pool.query(`SELECT count(*)::int AS c ${FROM}${where}`, params)).rows[0].c);
    const rows = (await pool.query(
      `${SELECT} ${FROM}${where} ORDER BY s.submitted_at, s.id LIMIT ${limit}`, params)).rows;
    res.json({
      scope: scope.level, can_review: await mayReview(u), total, truncated: total > rows.length,
      submissions: rows.map((r) => shape(r, u.id)),
    });
  }));

  // ── One submission, with the task's earlier versions ──────────────────────
  app.get(`${P}/mcp/creator/submissions/:id`, asyncHandler(async (req, res) => {
    const u = me(res);
    if (!(await k.requireCreatorNetwork(res, u))) return;
    const scope = await k.creatorScopeOf(u);
    const id = idOf(getSingleParam(req.params.id));
    const params: unknown[] = [id];
    /* Not there and out of scope answer alike, because the scope is part of
       the question asked of the database rather than a check made afterwards. */
    const r = id
      ? (await pool.query(`${SELECT} ${FROM} WHERE s.id = $1${scoped(scope, params)}`, params)).rows[0] as Row | undefined
      : undefined;
    if (!r) return sendError(res, 404, "Submission not found.");
    const history = (await pool.query(
      `SELECT v.id, v.version_no, v.status, v.submitted_at, v.reviewed_at, v.review_comment, rv.full_name AS reviewer_name
         FROM mo_creator_submissions v LEFT JOIN users rv ON rv.id = v.reviewed_by
        WHERE v.assignment_id = $1 ORDER BY v.version_no DESC LIMIT 20`, [r.assignment_id])).rows;
    const why = reviewRefusal(r, await mayReview(u), u.id);
    res.json({
      submission: {
        ...shape(r, u.id),
        reviewed_by: person(r.reviewed_by, r.reviewer_name), reviewed_by_me: !!r.reviewed_by && String(r.reviewed_by) === u.id,
        reviewed_at: r.reviewed_at ?? null, review_comment: untrusted(r.review_comment),
      },
      // Every version of this task, newest first: what was asked for last time is how this one is judged.
      history: history.map((v) => ({
        id: Number(v.id), version: Number(v.version_no), status: v.status, submitted_at: v.submitted_at,
        reviewed_by: v.reviewer_name ?? null, reviewed_at: v.reviewed_at ?? null, review_comment: untrusted(v.review_comment),
      })),
      you_can: { review: !why }, not_reviewable_because: why,
    });
  }));
}
