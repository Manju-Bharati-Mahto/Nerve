/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — WHATSAPP: WHAT THE CONSOLE MAY CALL  (/api/v1/whatsapp/*)

   The Digital Communication department's bot fills a form in with somebody on
   the Media Crew, and sends it here. One form becomes ONE ordinary Nerve
   action, made as the person who sent it:

     new project     POST  /projects
     add work        POST  /projects/:id/work
     reassign        POST  /deliverables/:id/assignee
     change dates    PATCH /projects/:id

   HOW. A form is checked, turned into the body the browser would have sent,
   and the request is handed on to that very route with res.locals.currentUser
   set to the sender. No rule of Nerve's is re-written here: who may create,
   who may be assigned, duplicates, notifications, My Day and the audit log are
   the existing handlers' own. What this file adds is everything around that:

     · the console proves itself with a key        (X-Nerve-Key)
     · the sender is whoever in the crew has that WhatsApp number
     · only an Admin, a Team Lead or the Coordinator may use the forms
     · a form is performed once, however many times it is sent
     · the answer comes back as something a bot can say

   THE KEY IS POWERFUL AND THIS LIST IS WHAT LIMITS IT. Holding it means being
   believed about who is sending. So it reaches these four actions and the
   lists a form needs, and nothing else: it cannot delete, approve, change a
   status, read anyone's number, or reach another department.

   Contract for the console's developers: docs/WHATSAPP_API.md
   ═══════════════════════════════════════════════════════════════════════════ */
import type express from "express";
import rateLimit from "express-rate-limit";
import { createHash } from "node:crypto";
import { pool, getUserById } from "./db.js";
import { config } from "./config.js";
import { crewWithPhones, getWhatsAppSettings, isWhatsAppKey, waPhone } from "./mediaops-whatsapp-db.js";
import { kickWhatsApp, queueWhatsApp, recordWhatsAppStatus, type OutgoingMessage } from "./mediaops-whatsapp-outbox.js";

/** Structurally the CurrentUser of mediaops-api.ts (importing it would be a cycle). */
interface Actor { id: string; role: string; team: string | null; full_name?: string }
type Handler = (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>;

/** What this file borrows from registerMediaOpsApi(), so that it decides nothing itself. */
export interface WhatsAppKit {
  asyncHandler: (fn: Handler) => express.RequestHandler;
  moRoleOf: (u: Actor) => "admin" | "team_lead" | "employee" | null;
  isCoordinator: (u: Actor) => Promise<boolean>;
  assignableMemberIds: (u: Actor) => Promise<Set<string>>;
  nerveToday: () => string;
}

const W = "/api/v1/whatsapp";
const M = "/api/v1/media";
const MAX_WORK_ROWS = 15;
const PRIORITIES = ["normal", "high", "urgent", "low"];
/** A project work can still be added to or moved on. */
const OPEN_PROJECT = ["proposed", "approved", "planning", "in_production", "in_review", "on_hold"];
const OPEN_DELIVERABLE = ["not_started", "in_progress", "in_review", "changes_requested", "approved"];

type Kind = "new_project" | "add_work" | "reassign" | "change_dates";
interface FieldError { field: string; message: string }

/** A form that will not be acted on. Carries the sentence the sender is told. */
class Refusal extends Error {
  /** Who was refused, when that is known: the Admin page names them. */
  userId?: string;
  constructor(readonly status: number, readonly code: string, message: string, readonly errors: FieldError[] = []) { super(message); }
}

// ── Reading a form ──────────────────────────────────────────────────────────
/* A form field arrives as a string, a number, "" or not at all, depending on
   how the console builds it. All four mean what they look like. */
const text = (v: unknown): string => (v == null || typeof v === "object" ? "" : String(v).trim());
const idOf = (v: unknown): number | null => { const s = text(v); return /^[1-9]\d{0,14}$/.test(s) ? Number(s) : null; };
/** Two lines for a person's own words; everything else is one line. */
const oneLine = (v: unknown) => text(v).replace(/\s+/g, " ");

function dateOf(v: unknown): string | null {
  const s = text(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

class Form {
  readonly errors: FieldError[] = [];
  constructor(readonly b: Record<string, unknown>) {}
  bad(field: string, message: string): null { this.errors.push({ field, message }); return null; }
  has(field: string): boolean { return text(this.b[field]) !== ""; }
  date(field: string, label: string, required = false): string | null {
    if (!this.has(field)) return required ? this.bad(field, `Choose the ${label}.`) : null;
    return dateOf(this.b[field]) ?? this.bad(field, `The ${label} must be a date like 2026-12-15.`);
  }
  time(field: string, label: string): string | null {
    if (!this.has(field)) return null;
    const s = text(this.b[field]);
    return isTime(s) ? s : this.bad(field, `The ${label} must be a time like 09:30 (24-hour).`);
  }
  words(field: string, label: string, max: number): string {
    const s = field === "notes" ? text(this.b[field]) : oneLine(this.b[field]);
    if (s.length > max) { this.bad(field, `The ${label} must be ${max} characters or fewer.`); return ""; }
    return s;
  }
  /** Everything wrong with it, said at once rather than one mistake at a time. */
  check(): void {
    if (this.errors.length)
      throw new Refusal(400, "invalid_form", this.errors.map((e) => e.message).join(" "), this.errors);
  }
}

// ── Saying things ───────────────────────────────────────────────────────────
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const sayDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const sayTime = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
interface When { start_date: string | null; end_date: string | null; start_time: string | null; end_time: string | null }
function sayWhen(p: When): string {
  if (!p.start_date) return "Date not set";
  const oneDay = !p.end_date || p.end_date === p.start_date;
  const st = p.start_time ? sayTime(p.start_time) : "", et = p.end_time ? sayTime(p.end_time) : "";
  if (oneDay) return sayDate(p.start_date) + (st && et ? `, ${st} to ${et}` : st ? `, from ${st}` : et ? `, until ${et}` : "");
  return `${sayDate(p.start_date)}${st ? `, ${st}` : ""} to ${sayDate(p.end_date as string)}${et ? `, ${et}` : ""}`;
}
const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;
const names = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
/** WhatsApp draws * _ ~ ` as formatting; somebody's project name must not. */
const plain = (s: string) => s.replace(/[*_~`]/g, "");
const bold = (s: string) => `*${plain(s)}*`;
const short = (s: string, max: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const base = () => config.appBaseUrl.replace(/\/+$/, "");
const projectUrl = (id: number) => `${base()}/api/media-ops/#/media/projects/${id}`;
const myDayUrl = () => `${base()}/api/media-ops/#/media/my-day`;

/** An entry in a WhatsApp Flow dropdown: string id, title ≤ 30, description ≤ 300. */
const option = (id: unknown, title: string, description?: string | null) =>
  ({ id: String(id), title: short(title, 30), ...(description ? { description: short(description, 300) } : {}) });

// ── What Nerve holds ────────────────────────────────────────────────────────
interface ProjectRow extends When {
  id: number; code: string; name: string; status: string; venue: string | null; owner_id: string | null;
}
async function projectById(id: number): Promise<ProjectRow | null> {
  const r = (await pool.query(
    `SELECT id, code, name, status, venue, owner_id, start_date::text AS start_date, end_date::text AS end_date, start_time, end_time
       FROM mo_projects WHERE id=$1 AND deleted_at IS NULL`, [id])).rows[0];
  return r ? { ...r, id: Number(r.id) } : null;
}
const LIVE_TYPES = `SELECT id, name FROM mo_project_types WHERE is_active AND archived_at IS NULL ORDER BY sort_order, id`;
/* A deliverable type whose work Nerve knows how to log — the same test
   workTypeOfDeliverableType() makes, so a form never offers one it refuses. */
const LIVE_DELIVERABLE_TYPES = `
  SELECT dt.id, dt.name FROM mo_deliverable_types dt
   WHERE dt.is_active AND dt.archived_at IS NULL
     AND EXISTS (SELECT 1 FROM mo_work_types wt WHERE wt.is_active AND wt.archived_at IS NULL AND wt.form_template='standard_task'
                  AND (wt.id = dt.work_type_id OR lower(wt.name)='general task'))
   ORDER BY dt.sort_order, dt.id`;

export function registerWhatsAppConsoleApi(app: express.Express, k: WhatsAppKit): void {
  const { asyncHandler } = k;

  // ── Who is calling, and for whom ──────────────────────────────────────────
  app.use(W, rateLimit({
    windowMs: 60_000, max: 240, standardHeaders: "draft-7", legacyHeaders: false,
    message: { ok: false, code: "too_fast", message: "Too many requests. Wait a minute and try again.",
               reply: "Nerve is busy. Please try again in a minute." },
  }));
  app.use(W, (req, res, next) => { res.setHeader("Cache-Control", "no-store"); void gate(req, res, next).catch(next); });

  const say = (res: express.Response, r: Refusal) => res.status(r.status).json({
    ok: false, code: r.code, message: r.message, errors: r.errors, reply: refusalReply(r) });
  const refusalReply = (r: { status: number; message: string }) => r.status >= 500
    ? `Nerve could not finish this.\n${r.message}` : `Nothing was changed in Nerve.\n${r.message}`;

  async function gate(req: express.Request, res: express.Response, next: express.NextFunction) {
    const s = await getWhatsAppSettings();
    const key = req.headers["x-nerve-key"];
    if (typeof key !== "string" || !isWhatsAppKey(s, key.trim()))
      return res.status(401).json({ ok: false, code: "bad_key", message: "The X-Nerve-Key header is missing or is not the current key.",
        reply: "The WhatsApp console is not connected to Nerve. Please tell the Media Ops Admin." });
    if (!s.enabled)
      return res.status(503).json({ ok: false, code: "switched_off", message: "WhatsApp is switched off in Nerve.",
        reply: "WhatsApp forms are switched off in Nerve at the moment. Please tell the Media Ops Admin." });
    if (!s.key_last_used_at || Date.now() - new Date(s.key_last_used_at).getTime() > 60_000)
      await pool.query(`UPDATE mo_whatsapp_settings SET key_last_used_at=NOW() WHERE id=1`);
    return next();
  }

  interface Sender { user: Actor; role: "admin" | "team_lead" | "coordinator"; phone: string }
  async function senderOf(raw: unknown): Promise<Sender> {
    const phone = waPhone(raw);
    if (!phone) throw new Refusal(400, "invalid_form", "sender_phone must be the sender's WhatsApp number, for example 919876543210.",
      [{ field: "sender_phone", message: "This is not a WhatsApp number." }]);
    const matches = (await crewWithPhones()).filter((c) => c.phone === phone);
    if (!matches.length)
      throw new Refusal(403, "sender_unknown", "Your WhatsApp number is not linked to a Nerve account. Ask the Media Ops Admin to add it in Nerve.");
    // Two people, one number: guessing which would put one's name on the other's work.
    if (matches.length > 1)
      throw new Refusal(403, "sender_ambiguous", "Your WhatsApp number is on more than one Nerve account. Ask the Media Ops Admin to correct it.");
    const found = await getUserById(matches[0].id);
    if (!found) throw new Refusal(403, "sender_unknown", "Your Nerve account could not be found.");
    const { password_hash: _never, ...user } = found as unknown as Actor & { password_hash?: string };
    const role = await k.isCoordinator(user) ? "coordinator" : k.moRoleOf(user);
    if (role !== "admin" && role !== "team_lead" && role !== "coordinator")
      throw Object.assign(new Refusal(403, "sender_not_allowed", "Only a Media Ops Admin, a Team Lead or the Coordinator can use these forms."),
        { userId: user.id });
    return { user, role, phone };
  }

  /** A handler that may refuse. */
  const route = (fn: Handler) => asyncHandler(async (req, res, next) => {
    try { return await fn(req, res, next); }
    catch (e) { if (e instanceof Refusal) return say(res, e); throw e; }
  });
  const param = (req: express.Request, name: string): number => {
    const id = idOf(req.params[name]);
    if (!id) throw new Refusal(404, "not_found", "That could not be found in Nerve.");
    return id;
  };

  // ── Reads: what a form's dropdowns offer ──────────────────────────────────
  app.get(`${W}/ping`, route(async (_req, res) =>
    res.json({ ok: true, service: "Nerve Media Ops", today: k.nerveToday() })));

  async function peopleFor(user: Actor) {
    const ids = [...await k.assignableMemberIds(user)];
    if (!ids.length) return [];
    return (await pool.query(
      `SELECT u.id, u.full_name,
              (SELECT string_agg(t.name, ', ' ORDER BY t.name) FROM mo_teams t
                WHERE t.is_active AND t.archived_at IS NULL
                  AND (t.lead_user_id=u.id OR EXISTS (SELECT 1 FROM mo_team_members tm WHERE tm.team_id=t.id AND tm.user_id=u.id))) AS teams
         FROM users u WHERE u.id = ANY($1::text[]) AND u.team='media' AND COALESCE(u.status,'active')='active' ORDER BY u.full_name`, [ids])).rows;
  }

  app.get(`${W}/options`, route(async (req, res) => {
    const s = await senderOf(req.query.sender_phone);
    const coordinator = s.role === "coordinator";
    const [types, dtypes, teams, projects, people] = await Promise.all([
      pool.query(LIVE_TYPES), pool.query(LIVE_DELIVERABLE_TYPES),
      // A Team Lead raises projects for a team they lead; offering another would only be refused.
      pool.query(`SELECT t.id, t.name, u.full_name AS lead FROM mo_teams t JOIN users u ON u.id=t.lead_user_id AND COALESCE(u.status,'active')='active'
                   WHERE t.is_active AND t.archived_at IS NULL AND ($1::text IS NULL OR t.lead_user_id=$1)
                   ORDER BY t.sort_order, t.name`, [s.role === "team_lead" ? s.user.id : null]),
      pool.query(`SELECT id, code, name, start_date::text AS start_date, end_date::text AS end_date, start_time, end_time
                    FROM mo_projects WHERE deleted_at IS NULL AND status = ANY($1::text[])
                   ORDER BY start_date DESC NULLS LAST, id DESC LIMIT 100`, [OPEN_PROJECT]),
      coordinator ? Promise.resolve([]) : peopleFor(s.user),
    ]);
    res.json({
      ok: true,
      today: k.nerveToday(),
      sender: { name: s.user.full_name ?? "", role: s.role, must_choose_team: coordinator, can_assign_people: !coordinator },
      project_types: types.rows.map((r) => option(r.id, r.name)),
      deliverable_types: dtypes.rows.map((r) => option(r.id, r.name)),
      people: people.map((r) => option(r.id, r.full_name, r.teams)),
      teams: teams.rows.map((r) => option(r.id, r.name, `Lead: ${r.lead}`)),
      priorities: PRIORITIES.map((p) => option(p, p[0].toUpperCase() + p.slice(1))),
      times: Array.from({ length: 48 }, (_, i) => {
        const t = `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
        return option(t, sayTime(t));
      }),
      projects: projects.rows.map((r) => option(r.id, r.name, `${r.code} · ${sayWhen(r)}`)),
    });
  }));

  app.get(`${W}/projects/:id`, route(async (req, res) => {
    await senderOf(req.query.sender_phone);
    const p = await projectById(param(req, "id"));
    if (!p) throw new Refusal(404, "not_found", "That project could not be found in Nerve.");
    const { rows } = await pool.query(
      `SELECT d.id, d.title, d.due_date::text AS due_date, u.full_name FROM mo_deliverables d LEFT JOIN users u ON u.id=d.owner_id
        WHERE d.project_id=$1 AND d.deleted_at IS NULL AND d.status = ANY($2::text[])
          AND COALESCE(d.dispatch_status,'none') NOT IN ('sent','delivered','archived')
        ORDER BY d.due_date NULLS LAST, d.id LIMIT 100`, [p.id, OPEN_DELIVERABLE]);
    res.json({
      ok: true,
      project: { id: String(p.id), code: p.code, name: p.name, status: p.status, start_date: p.start_date, end_date: p.end_date,
                 start_time: p.start_time, end_time: p.end_time, venue: p.venue, when: sayWhen(p), url: projectUrl(p.id) },
      deliverables: rows.map((r) => option(r.id, r.title,
        `${r.full_name ? `With ${r.full_name}` : "Not assigned yet"}${r.due_date ? ` · due ${sayDate(r.due_date)}` : ""}`)),
    });
  }));

  // ── Delivery reports ──────────────────────────────────────────────────────
  app.post(`${W}/messages/:id/status`, route(async (req, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const status = text(b.status);
    if (!["sent", "delivered", "read", "failed"].includes(status))
      throw new Refusal(400, "invalid_form", "status must be sent, delivered, read or failed.");
    const r = await recordWhatsAppStatus(String(req.params.id), status, oneLine(b.error).slice(0, 300) || null);
    if (r === "unknown") throw new Refusal(404, "not_found", "Nerve did not send a message with that id.");
    res.json({ ok: true });
  }));

  // ── A form, from arriving to answered ─────────────────────────────────────
  /** What a form turns into: the Nerve route to hand it to, and what to say when that has worked. */
  interface Plan {
    method: "POST" | "PATCH"; url: string; body: Record<string, unknown>;
    done: (answer: Record<string, unknown>) => Promise<Done>;
  }
  interface Done { projectId: number; summary: string; reply: string; messages: OutgoingMessage[]; extra?: Record<string, unknown> }
  type Planner = (s: Sender, b: Record<string, unknown>, id: number) => Promise<Plan>;

  const canonical = (v: unknown): string => v === null || typeof v !== "object" ? JSON.stringify(v) ?? "null"
    : Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
    : `{${Object.keys(v).sort().map((key) => `${JSON.stringify(key)}:${canonical((v as Record<string, unknown>)[key])}`).join(",")}}`;

  /**
   * Claim a form, so that it is acted on once. The console retries when it did
   * not hear an answer, and a retry must not create the project again.
   * Returns the row's id, or the answer the first attempt was given.
   */
  async function claim(kind: Kind, submission: string, fingerprint: string, b: Record<string, unknown>):
      Promise<{ id: number } | { replay: unknown; status: number }> {
    const phone = waPhone(b.sender_phone);
    const fresh = (await pool.query(
      `INSERT INTO mo_whatsapp_forms (submission_id, fingerprint, kind, sender_phone, request) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (submission_id) DO NOTHING RETURNING id`, [submission, fingerprint, kind, phone, JSON.stringify(b)])).rows[0];
    if (fresh) return { id: Number(fresh.id) };
    // A refused form changed nothing, so the same one may be put right and sent again.
    const again = (await pool.query(
      `UPDATE mo_whatsapp_forms SET status='received', fingerprint=$2, kind=$3, sender_phone=$4, request=$5, reply=NULL, code=NULL,
              http_status=NULL, response=NULL, finished_at=NULL, updated_at=NOW()
        WHERE submission_id=$1 AND status='refused' RETURNING id`,
      [submission, fingerprint, kind, phone, JSON.stringify(b)])).rows[0];
    if (again) return { id: Number(again.id) };
    const was = (await pool.query(`SELECT * FROM mo_whatsapp_forms WHERE submission_id=$1`, [submission])).rows[0];
    if (was.fingerprint !== fingerprint)
      throw new Refusal(422, "submission_reused", "This submission_id was already used for a different form.");
    if (was.status === "done") return { replay: { ...was.response, replayed: true }, status: 200 };
    if (was.status === "received" && Date.now() - new Date(was.updated_at).getTime() < 120_000)
      throw new Refusal(409, "in_progress", "This form is already being processed. Wait a moment.");
    /* It failed part-way, or the server stopped in the middle of it. Nobody
       can say from here whether it happened, so it is not tried again. */
    throw new Refusal(409, "check_nerve", "This form was not completed. Check in Nerve whether it was saved, then fill in a new form if it was not.");
  }

  const settle = (id: number, f: { status: "done" | "refused" | "failed"; http: number; reply: string; code?: string | null;
                                   summary?: string; projectId?: number | null; response: unknown }) =>
    pool.query(
      `UPDATE mo_whatsapp_forms SET status=$2, http_status=$3, reply=$4, code=$5, summary=COALESCE($6,summary),
              project_id=COALESCE($7,project_id), response=$8, finished_at=NOW(), updated_at=NOW() WHERE id=$1`,
      [id, f.status, f.http, f.reply, f.code ?? null, f.summary ?? null, f.projectId ?? null, JSON.stringify(f.response)]);

  /** Who was told, in the words the sender reads. Only says what is known now. */
  function toldLine(queued: Array<{ name: string; queued: boolean; reason: string | null }>): string {
    const yes = queued.filter((q) => q.queued).map((q) => q.name);
    const why = new Map<string, string[]>();
    for (const q of queued) if (!q.queued) why.set(q.reason ?? "", [...(why.get(q.reason ?? "") ?? []), q.name]);
    return [
      ...(yes.length ? [`Being told on WhatsApp: ${names(yes)}.`] : []),
      ...[...why].map(([reason, who]) => `Not told on WhatsApp: ${names(who)}. ${reason}`),
    ].join("\n");
  }

  const form = (kind: Kind, plan: Planner) => route(async (req, res, next) => {
    const b = (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {}) as Record<string, unknown>;
    const submission = text(b.submission_id);
    if (!/^[\x21-\x7e]{8,200}$/.test(submission))
      throw new Refusal(400, "invalid_form", "submission_id must be a value unique to this form, 8 to 200 characters, for example the WhatsApp message id.",
        [{ field: "submission_id", message: "Missing or not usable." }]);
    const target = req.params.id ? param(req, "id") : 0;
    const fingerprint = createHash("sha256").update(`${kind} ${target}\n${canonical(b)}`).digest("hex");
    const claimed = await claim(kind, submission, fingerprint, b);
    if ("replay" in claimed) return res.status(claimed.status).json(claimed.replay);
    const formId = claimed.id;

    const refuse = async (r: Refusal) => {
      const body = { ok: false, form_id: formId, code: r.code, message: r.message, errors: r.errors, reply: refusalReply(r) };
      await settle(formId, { status: r.status >= 500 ? "failed" : "refused", http: r.status, reply: body.reply, code: r.code, response: body });
      return { status: r.status, body };
    };
    let sender: Sender, p: Plan;
    try {
      const named = oneLine(b.name);
      if (named) await pool.query(`UPDATE mo_whatsapp_forms SET summary=$2 WHERE id=$1`, [formId, short(named, 120)]);
      sender = await senderOf(b.sender_phone);
      await pool.query(`UPDATE mo_whatsapp_forms SET user_id=$2 WHERE id=$1`, [formId, sender.user.id]);
      p = await plan(sender, b, target);
    } catch (e) {
      if (e instanceof Refusal && e.userId) await pool.query(`UPDATE mo_whatsapp_forms SET user_id=$2 WHERE id=$1`, [formId, e.userId]);
      if (e instanceof Refusal) { const a = await refuse(e); return res.status(a.status).json(a.body); }
      await refuse(new Refusal(500, "failed", "Something went wrong.")).catch(() => {});
      throw e;
    }

    const finish = async (status: number, answer: Record<string, unknown>): Promise<{ status: number; body: unknown }> => {
      if (status >= 500)
        return refuse(new Refusal(500, "failed", "Something went wrong. Check in Nerve whether it was saved before sending the form again."));
      if (status >= 400) return refuse(new Refusal(status, "refused_by_nerve", text(answer.message) || "Nerve refused this."));
      const d = await p.done(answer);
      const queued = await queueWhatsApp(d.messages.map((m) => ({ ...m, formId, projectId: d.projectId })));
      const told = toldLine(queued);
      const reply = told ? `${d.reply}\n${told}` : d.reply;
      const row = await projectById(d.projectId);
      const body = {
        ok: true, form_id: formId, kind, reply,
        project: row ? { id: String(row.id), code: row.code, name: row.name, when: sayWhen(row), venue: row.venue, url: projectUrl(row.id) } : null,
        told: queued.map((q) => ({ name: q.name, queued: q.queued, reason: q.reason })),
        ...d.extra,
      };
      await settle(formId, { status: "done", http: status, reply, summary: d.summary, projectId: d.projectId, response: body });
      kickWhatsApp();
      return { status, body };
    };

    /* Hand it on. The route below answers as it would a browser; that answer is
       caught here and turned into the console's. Nothing else on the request
       is trusted: the body is the one built above, the person the one found. */
    const send = res.json.bind(res);
    res.json = ((answer?: unknown) => {
      res.json = send;
      void finish(res.statusCode, (answer ?? {}) as Record<string, unknown>).catch(async (e) => {
        console.error("WhatsApp form could not be answered:", e);
        const ok = res.statusCode < 400;
        const body = ok
          ? { ok: true, form_id: formId, kind, reply: "Saved in Nerve." }
          : { ok: false, form_id: formId, code: "failed", message: "Something went wrong.", errors: [], reply: "Nerve could not finish this." };
        await settle(formId, { status: ok ? "done" : "failed", http: res.statusCode, reply: body.reply, response: body }).catch(() => {});
        return { status: res.statusCode, body };
      }).then((a) => { if (!res.headersSent) res.status(a.status).json(a.body); });
      return res;
    }) as express.Response["json"];
    res.locals.currentUser = sender.user;
    res.locals.whatsapp = { formId };
    req.body = p.body;
    req.method = p.method;
    req.url = p.url;
    next();
  });

  // ── Messages ──────────────────────────────────────────────────────────────
  interface Person { id: string; full_name: string; mobile: string | null }
  async function peopleById(ids: string[]): Promise<Map<string, Person>> {
    const { rows } = await pool.query(
      `SELECT id, full_name, mobile FROM users WHERE id = ANY($1::text[]) AND team='media' AND COALESCE(status,'active')='active'`, [[...new Set(ids)]]);
    return new Map(rows.map((r) => [String(r.id), r as Person]));
  }
  const by = (s: Sender) => s.user.full_name ?? "Your Team Lead";

  const assignedMessage = (s: Sender, to: Person, p: ProjectRow, work: string[]): OutgoingMessage => ({
    event: "work_assigned", userId: to.id, toName: to.full_name, mobile: to.mobile,
    variables: { name: firstName(to.full_name), assigned_by: by(s), project: plain(p.name), when: sayWhen(p), venue: plain(p.venue ?? ""), work: plain(work.join("; ")) },
    body: [`Hi ${firstName(to.full_name)}, ${by(s)} has assigned you work on ${bold(p.name)}.`, `When: ${sayWhen(p)}`,
           ...(p.venue ? [`Venue: ${plain(p.venue)}`] : []), `Your work: ${plain(work.join("; "))}`, `See it in Nerve: ${myDayUrl()}`].join("\n"),
  });

  // ── 1. New project ────────────────────────────────────────────────────────
  app.post(`${W}/projects`, form("new_project", async (s, b) => {
    const f = new Form(b);
    const name = oneLine(b.name);
    if (name.length < 3 || name.length > 120) f.bad("name", "The project name must be 3 to 120 characters.");
    const [types, dtypes] = await Promise.all([pool.query(LIVE_TYPES), pool.query(LIVE_DELIVERABLE_TYPES)]);
    const typeId = idOf(b.project_type_id);
    if (!typeId || !types.rows.some((r) => Number(r.id) === typeId)) f.bad("project_type_id", "Choose the project type.");
    const start = f.date("start_date", "start date", true);
    const end = f.date("end_date", "end date") ?? start;
    if (start && end && end < start) f.bad("end_date", "The end date must be on or after the start date.");
    const st = f.time("start_time", "start time"), et = f.time("end_time", "end time");
    if (start && start === end && st && et && et <= st) f.bad("end_time", "On a one-day project the end time must be after the start time.");
    const venue = f.words("venue", "venue", 160), notes = f.words("notes", "notes", 2000);
    const priority = oneLine(b.priority).toLowerCase() || "normal";
    if (!PRIORITIES.includes(priority)) f.bad("priority", "Priority must be urgent, high, normal or low.");
    const teamId = f.has("team_id") ? idOf(b.team_id) ?? f.bad("team_id", "Choose the team from the list.") : null;
    if (s.role === "coordinator" && !f.has("team_id")) f.bad("team_id", "Choose the team this project is for.");

    const rows = (Array.isArray(b.work) ? b.work : []).filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
      .filter((r) => text(r.deliverable_type_id) || text(r.person_id) || text(r.title));
    if (rows.length > MAX_WORK_ROWS) f.bad("work", `One form can hold ${MAX_WORK_ROWS} rows of work.`);
    const may = s.role === "coordinator" ? null : await k.assignableMemberIds(s.user);
    const work = rows.slice(0, MAX_WORK_ROWS).map((r, i) => {
      const at = `work[${i}]`, n = rows.length > 1 ? ` in row ${i + 1}` : "";
      const type = idOf(r.deliverable_type_id);
      if (!type || !dtypes.rows.some((t) => Number(t.id) === type)) f.bad(`${at}.deliverable_type_id`, `Choose what has to be delivered${n}.`);
      const person = text(r.person_id);
      if (person && may && !may.has(person)) f.bad(`${at}.person_id`, `Choose a person from the list${n}.`);
      const due = text(r.due_date) ? dateOf(r.due_date) ?? f.bad(`${at}.due_date`, `The due date${n} must be a date like 2026-12-15.`) : end;
      const title = oneLine(r.title);
      if (title.length > 160) f.bad(`${at}.title`, `The title${n} must be 160 characters or fewer.`);
      return { deliverable_type_id: type, title, owner_id: person || null, due_date: due, priority };
    });
    f.check();
    return {
      method: "POST", url: `${M}/projects`,
      body: { name, project_type_id: typeId, description: notes, start_date: start, end_date: end, start_time: st, end_time: et,
              venue: venue || null, priority, ...(teamId ? { team_id: teamId } : {}), deliverables: work },
      done: async (a) => {
        const id = Number((a.project as { id: unknown }).id);
        const p = await projectById(id) as ProjectRow;
        const made = (await pool.query(
          `SELECT d.title, d.owner_id, d.due_date::text AS due_date, u.full_name FROM mo_deliverables d LEFT JOIN users u ON u.id=d.owner_id
            WHERE d.project_id=$1 AND d.deleted_at IS NULL ORDER BY d.id`, [id])).rows;
        const per = new Map<string, string[]>();
        for (const d of made) if (d.owner_id)
          per.set(String(d.owner_id), [...(per.get(String(d.owner_id)) ?? []), `${d.title}${d.due_date ? ` (due ${sayDate(d.due_date)})` : ""}`]);
        const lead = p.owner_id && p.owner_id !== s.user.id && !per.has(p.owner_id) ? p.owner_id : null;
        const people = await peopleById([...per.keys(), ...(lead ? [lead] : [])]);
        const messages: OutgoingMessage[] = [];
        for (const [uid, items] of per) {
          const to = people.get(uid);
          if (to && uid !== s.user.id) messages.push(assignedMessage(s, to, p, items));
        }
        // Routed to a team: its lead is who has to act on it now.
        const to = lead ? people.get(lead) : null;
        if (to) {
          const scope = made.length ? made.map((d) => String(d.title)).join("; ") : "No deliverables yet";
          messages.push({ event: "project_to_lead", userId: to.id, toName: to.full_name, mobile: to.mobile,
            variables: { name: firstName(to.full_name), assigned_by: by(s), project: plain(p.name), when: sayWhen(p), venue: plain(p.venue ?? ""), work: plain(scope) },
            body: [`Hi ${firstName(to.full_name)}, ${by(s)} has given your team a new project: ${bold(p.name)}.`, `When: ${sayWhen(p)}`,
                   ...(p.venue ? [`Venue: ${plain(p.venue)}`] : []), `To deliver: ${plain(scope)}`, `Assign it in Nerve: ${projectUrl(id)}`].join("\n") });
        }
        const lines = made.map((d) => `• ${d.full_name ? plain(d.full_name) : "Not assigned yet"}: ${plain(d.title)}`);
        return { projectId: id, summary: p.name, messages,
          reply: [`Project created in Nerve: ${bold(p.name)} (${p.code})`, `When: ${sayWhen(p)}`,
                  ...(p.venue ? [`Venue: ${plain(p.venue)}`] : []), ...lines].join("\n") };
      },
    };
  }));

  async function openProject(id: number): Promise<ProjectRow> {
    const p = await projectById(id);
    if (!p) throw new Refusal(404, "not_found", "That project could not be found in Nerve.");
    if (!OPEN_PROJECT.includes(p.status))
      throw new Refusal(409, "project_closed", `${p.name} (${p.code}) is ${p.status.replace("_", " ")}, so it can't be changed from WhatsApp.`);
    return p;
  }

  // ── 2. Add work to a project ──────────────────────────────────────────────
  app.post(`${W}/projects/:id/work`, form("add_work", async (s, b, id) => {
    const p = await openProject(id);
    const f = new Form(b);
    const type = (await pool.query(LIVE_DELIVERABLE_TYPES)).rows.find((r) => Number(r.id) === idOf(b.deliverable_type_id));
    if (!type) f.bad("deliverable_type_id", "Choose what has to be delivered.");
    const person = text(b.person_id);
    if (!person) f.bad("person_id", "Choose who will do it.");
    else if (s.role !== "coordinator" && !(await k.assignableMemberIds(s.user)).has(person)) f.bad("person_id", "Choose a person from the list.");
    const due = f.date("due_date", "due date") ?? p.end_date;
    const title = f.words("title", "title", 160) || (type ? String(type.name) : "");
    f.check();
    // Theirs from the day the project starts, unless it is due before then.
    const start = p.start_date && p.start_date > k.nerveToday() && (!due || p.start_date <= due) ? p.start_date : null;
    return {
      method: "POST", url: `${M}/projects/${id}/work`,
      body: { title, assignees: [person], owner_id: person, start_date: start, due_date: due, notes: "",
              new_deliverable: { deliverable_type_id: Number(type?.id), title: f.has("title") ? title : "", due_date: due } },
      done: async (a) => {
        const made = String((a.deliverable as { title?: unknown } | null)?.title ?? title);
        const to = (await peopleById([person])).get(person);
        return { projectId: id, summary: `${made} on ${p.name}`,
          messages: to && to.id !== s.user.id ? [assignedMessage(s, to, p, [`${made}${due ? ` (due ${sayDate(due)})` : ""}`])] : [],
          reply: `Added to ${bold(p.name)} (${p.code})\n• ${plain(to?.full_name ?? "")}: ${plain(made)}${due ? `, due ${sayDate(due)}` : ""}` };
      },
    };
  }));

  // ── 3. Give a deliverable to somebody else ────────────────────────────────
  app.post(`${W}/deliverables/:id/reassign`, form("reassign", async (s, b, id) => {
    const d = (await pool.query(
      `SELECT id, project_id, title, owner_id, due_date::text AS due_date FROM mo_deliverables WHERE id=$1 AND deleted_at IS NULL`, [id])).rows[0];
    if (!d) throw new Refusal(404, "not_found", "That work could not be found in Nerve.");
    const p = await openProject(Number(d.project_id));
    const f = new Form(b);
    const person = text(b.person_id);
    if (!person) f.bad("person_id", "Choose who will do it now.");
    else if (s.role !== "coordinator" && !(await k.assignableMemberIds(s.user)).has(person)) f.bad("person_id", "Choose a person from the list.");
    f.check();
    const was = d.owner_id ? String(d.owner_id) : null;
    return {
      method: "POST", url: `${M}/deliverables/${id}/assignee`,
      // The form showed who has it and asked who should: that is the confirmation.
      body: { kind: "crew", user_id: person, confirm_reassign: true },
      done: async (a) => {
        const people = await peopleById([person, ...(was ? [was] : [])]);
        const to = people.get(person), from = was ? people.get(was) : undefined;
        const toName = to?.full_name ?? "";
        if (a.unchanged) return { projectId: p.id, summary: `${d.title} on ${p.name}`, messages: [], extra: { unchanged: true },
          reply: `${plain(toName)} already has ${plain(d.title)} on ${bold(p.name)}. Nothing needed changing.` };
        const messages: OutgoingMessage[] = [];
        if (to && to.id !== s.user.id) messages.push(assignedMessage(s, to, p, [`${d.title}${d.due_date ? ` (due ${sayDate(d.due_date)})` : ""}`]));
        if (from && from.id !== s.user.id)
          messages.push({ event: "work_moved", userId: from.id, toName: from.full_name, mobile: from.mobile,
            variables: { name: firstName(from.full_name), work: plain(d.title), project: plain(p.name), new_person: toName },
            body: `Hi ${firstName(from.full_name)}, ${plain(d.title)} on ${bold(p.name)} is now with ${toName}. You don't need to do it any more.` });
        return { projectId: p.id, summary: `${d.title} on ${p.name}`, messages,
          reply: `Reassigned on ${bold(p.name)} (${p.code})\n• ${plain(d.title)}: ${from ? `${plain(from.full_name)} to ` : ""}${plain(toName)}` };
      },
    };
  }));

  // ── 4. Change a project's dates, times or venue ───────────────────────────
  app.post(`${W}/projects/:id/dates`, form("change_dates", async (s, b, id) => {
    const p = await openProject(id);
    const f = new Form(b);
    let start = f.date("start_date", "start date"), end = f.date("end_date", "end date");
    const st = f.time("start_time", "start time"), et = f.time("end_time", "end time");
    const venue = f.words("venue", "venue", 160);
    if (!["start_date", "end_date", "start_time", "end_time", "venue"].some((x) => f.has(x)))
      f.bad("start_date", "Fill in a new date, time or venue.");
    // Only a new start: the event keeps its length.
    if (start && !f.has("end_date")) end = addDays(start, p.start_date && p.end_date ? Math.max(0, daysBetween(p.start_date, p.end_date)) : 0);
    start ??= p.start_date; end ??= p.end_date;
    if (start && end && end < start) f.bad("end_date", "The end date must be on or after the start date.");
    f.check();
    return {
      method: "PATCH", url: `${M}/projects/${id}`,
      body: { start_date: start, end_date: end, ...(st ? { start_time: st } : {}), ...(et ? { end_time: et } : {}), ...(venue ? { venue } : {}) },
      done: async () => {
        const now = await projectById(id) as ProjectRow;
        await moveWork(p, now);
        const ids = (await pool.query(
          `SELECT user_id FROM mo_project_assignments WHERE project_id=$1 AND removed_at IS NULL`, [id])).rows.map((r) => String(r.user_id));
        const messages = [...(await peopleById(ids)).values()].filter((x) => x.id !== s.user.id).map((to): OutgoingMessage => ({
          event: "dates_changed", userId: to.id, toName: to.full_name, mobile: to.mobile,
          variables: { name: firstName(to.full_name), changed_by: by(s), project: plain(now.name), when: sayWhen(now), venue: plain(now.venue ?? "") },
          body: [`Hi ${firstName(to.full_name)}, ${by(s)} has changed ${bold(now.name)}.`, `When: ${sayWhen(now)}`,
                 ...(now.venue ? [`Venue: ${plain(now.venue)}`] : []), `See it in Nerve: ${myDayUrl()}`].join("\n"),
        }));
        return { projectId: id, summary: now.name, messages,
          reply: [`Updated in Nerve: ${bold(now.name)} (${now.code})`, `When: ${sayWhen(now)}`, ...(now.venue ? [`Venue: ${plain(now.venue)}`] : [])].join("\n") };
      },
    };
  }));

  /**
   * Work follows the event. Nerve shows a person their work from the day it
   * starts, so an event moved to Friday must move its work to Friday too, or
   * the crew see it on the wrong day. Only what still carries the OLD dates
   * moves: a date somebody set for their own reason is theirs.
   */
  async function moveWork(was: ProjectRow, now: ProjectRow): Promise<void> {
    if (was.start_date && now.start_date && was.start_date !== now.start_date)
      await pool.query(
        `UPDATE mo_assignments a SET start_date = $3::date + (COALESCE(d.event_day,1) - 1)
           FROM mo_deliverables d
          WHERE a.deliverable_id=d.id AND a.project_id=$1 AND NOT COALESCE(a.is_smc,false) AND a.status IN ('not_started','in_progress','blocked')
            AND d.deleted_at IS NULL AND a.start_date = $2::date + (COALESCE(d.event_day,1) - 1)`, [was.id, was.start_date, now.start_date]);
    if (was.end_date && now.end_date && was.end_date !== now.end_date) {
      await pool.query(
        `UPDATE mo_assignments SET due_date=$3 WHERE project_id=$1 AND due_date=$2 AND NOT COALESCE(is_smc,false)
            AND status IN ('not_started','in_progress','blocked')`, [was.id, was.end_date, now.end_date]);
      await pool.query(
        `UPDATE mo_deliverables SET due_date=$3, updated_at=NOW() WHERE project_id=$1 AND due_date=$2 AND deleted_at IS NULL
            AND status = ANY($4::text[]) AND COALESCE(dispatch_status,'none') NOT IN ('sent','delivered','archived')`,
        [was.id, was.end_date, now.end_date, OPEN_DELIVERABLE]);
    }
  }

  /* Anything else under this prefix. Must stay last: without it, an unknown
     path would fall through to whatever is registered after these routes. */
  app.use(W, (_req, res) => res.status(404).json({ ok: false, code: "not_found", message: "Nerve has no such WhatsApp endpoint.", errors: [],
    reply: "Nerve could not do that." }));
}
