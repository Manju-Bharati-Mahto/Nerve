/* ═══════════════════════════════════════════════════════════════════════════
   NERVE MEDIA OPS — MCP: SCOPED READS  (/api/v1/media/mcp/*)

   The reads a connected AI application needs and the browser never did.

   The browser boots from GET /state and GET /projects — the whole department
   in one payload — and then hides, client-side, what its person may not see.
   That is acceptable for a page Nerve wrote; it is not acceptable for a model,
   which would simply be handed everything. So nothing here returns a bulk
   payload. Every endpoint below

     · applies visibility IN SQL, with the same predicate the single-record
       routes use (seesProject and friends, passed in from mediaops-api.ts —
       this file defines no permission rule of its own);
     · returns the smallest true answer: names resolved, internal columns
       left out, lists capped;
     · never returns an email address, a phone number, an IP address, a
       user-agent, a password hash or a token — for anyone, to anyone;
     · wraps text a person typed (descriptions, notes, review comments) as
       { untrusted_text: true, text }, so whatever reads it knows it is
       somebody's words and not an instruction.

   These routes are ordinary Media Ops routes: a browser session may call them
   too and gets the same answer. They are also the only project/deliverable
   list a token is allowed to reach (see mcp-allowlist.ts).
   ═══════════════════════════════════════════════════════════════════════════ */
import type express from "express";
import { randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { getMcpPolicy } from "./mcp-db.js";
import type { McpRequestInfo } from "./mcp-access.js";
import { boundToolResult } from "./ai/orchestrator.js";
import { prepareAiContextForProvider } from "./ai/egress.js";
import type { AiToolRegistry } from "./ai/tools/registry.js";
import type { AiUserContext } from "./ai/types.js";
import { registerEquipmentMcpApi } from "./mediaops-mcp-equipment.js";
import { registerRequestsMcpApi } from "./mediaops-mcp-requests.js";
import { registerSmcMcpApi } from "./mediaops-mcp-smc.js";
import { registerCreatorMcpApi } from "./mediaops-mcp-creator.js";

/** Structurally the CurrentUser of mediaops-api.ts (imported as a type there would be a cycle of values). */
export interface McpUser { id: string; role: string; team: string | null; full_name?: string; email?: string }

type Handler = (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>;

/**
 * Everything this file needs from registerMediaOpsApi()'s closure. Passing the
 * predicates in — rather than re-deriving them here — is what guarantees a
 * connected application is held to exactly the rules the browser is.
 */
export interface McpKit {
  P: string;
  asyncHandler: (fn: Handler) => express.RequestHandler;
  sendError: (res: express.Response, status: number, message: string) => void;
  getSingleParam: (v: string | string[]) => string;
  moRoleOf: (u: McpUser) => "admin" | "team_lead" | "employee" | null;
  requireMedia: (res: express.Response) => McpUser | null;
  requireModule: (res: express.Response, u: McpUser, key: string) => Promise<boolean>;
  allowsModule: (u: McpUser, key: string) => Promise<boolean>;
  effectiveModules: (u: McpUser) => Promise<string[]>;
  isCoordinator: (u: McpUser) => Promise<boolean>;
  isSmcManager: (u: McpUser) => Promise<boolean>;
  isSmcMember: (u: McpUser) => Promise<boolean>;
  seesProject: (u: McpUser, projectId: number) => Promise<boolean>;
  canManageProject: (u: McpUser, projectId: number) => Promise<boolean>;
  canAssignOnProject: (u: McpUser, projectId: number) => Promise<boolean>;
  leadsProjectOrAdmin: (u: McpUser, projectId: number) => Promise<boolean>;
  deliverableTeamIds: (deliverableId: number) => Promise<Set<string>>;
  reviewerRefusal: (u: McpUser, d: Record<string, unknown>) => Promise<{ status: number; message: string } | null>;
  deliverRefusal: (d: Record<string, unknown>) => Promise<string | null>;
  projectClosureBlockers: (projectId: number) => Promise<Array<{ id: number; title: string; reason: string }>>;
  canDecideLeaveFor: (u: McpUser, requesterId: string) => Promise<string | null>;
  canManageEquipment: (u: McpUser) => Promise<boolean>;
  canManageCasting: (u: McpUser) => Promise<boolean>;
  /** requireMedia + the equipment module. Answers 403 itself; null when refused. */
  requireEquipment: (res: express.Response) => Promise<McpUser | null>;
  /** Which inventory scopes this person may see (opaque: hand it to assetScopeOk). */
  inventoryScopeOf: (u: McpUser) => Promise<unknown>;
  /** Is this asset inside that scope? Out of scope must answer 404, never 403. */
  assetScopeOk: (scope: unknown, assetId: number | string) => Promise<boolean>;
  /** Admin or Operations Coordinator. Answers 403 itself; false when refused. */
  coordOnly: (res: express.Response, u: McpUser) => Promise<boolean>;
  /** Admin, the smc module, or the smc_manager duty. Answers 403 itself; null when refused. */
  requireSmcManager: (res: express.Response) => Promise<McpUser | null>;
  /** May read the Creator Network at all. Answers 403 itself; false when refused. */
  requireCreatorNetwork: (res: express.Response, u: McpUser) => Promise<boolean>;
  /** May review creator submissions. Answers 403 itself; false when refused. */
  requireCreatorReviewer: (res: express.Response, u: McpUser) => Promise<boolean>;
  /** How far this person's Creator Network view reaches. */
  creatorScopeOf: (u: McpUser) => Promise<{ level: "all" } | { level: "team"; teamIds: number[]; userId: string } | { level: "self"; userId: string }>;
  creatorRoleOf: (u: McpUser) => Promise<string | null>;
  canUseCreatorAi: (u: McpUser) => Promise<boolean>;
  buildAiUserContext: (u: McpUser) => Promise<AiUserContext>;
  aiRegistry: AiToolRegistry;
  audit: (actor: McpUser, action: string, entityType: string, entityId: number | null,
          before: unknown, after: unknown, req: express.Request, entityUid?: string | null) => Promise<void>;
  nerveToday: () => string;
}

/* ── Shapes ────────────────────────────────────────────────────────────── */

/** Text a person typed. Null when there is none, so an empty note costs nothing. */
export const untrusted = (v: unknown, max = 2000) => {
  const text = typeof v === "string" ? v.trim() : "";
  return text ? { untrusted_text: true as const, text: text.length > max ? `${text.slice(0, max)}…` : text } : null;
};
const person = (id: unknown, name: unknown) => (id ? { id: String(id), name: name ? String(name) : null } : null);
const num = (v: unknown) => (v == null ? null : Number(v));
const clampLimit = (v: unknown, def = 25, max = 50) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : def;
};
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const D = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;

/* The capabilities the gateway uses to decide which tools to OFFER. Offering
   is a convenience; the endpoint behind each tool remains the authority, so a
   capability here can only ever hide a tool, never grant an action. */
export const MCP_WRITE_CAPABILITIES = [
  "projects.create", "projects.work", "work.assign", "work.submit", "review.decide",
  "reports.write", "reports.review", "leave.request", "leave.decide",
  "equipment.book", "equipment.manage", "requests.manage", "notifications.read",
  "smc.member", "smc.manage", "creator.review", "creator.verdict",
] as const;

export function registerMediaOpsMcpApi(app: express.Express, k: McpKit): void {
  const { P, asyncHandler, sendError, getSingleParam } = k;
  const isAdmin = (u: McpUser) => k.moRoleOf(u) === "admin";
  const isTL = (u: McpUser) => k.moRoleOf(u) === "team_lead";
  const me = (res: express.Response) => res.locals.currentUser as McpUser;
  const mcpOf = (res: express.Response) => (res.locals.mcp ?? null) as McpRequestInfo | null;

  /** Admins, Team Leads and the Coordinator see every project; everyone else, their own. */
  const seesAllProjects = async (u: McpUser) => isAdmin(u) || isTL(u) || await k.isCoordinator(u);

  /* seesProject(), as a WHERE fragment — the same four ways an employee comes
     to see a project (owner, crew, deliverable owner, on a deliverable's
     team), written once so every list here filters exactly as the
     single-project route decides. `p` is mo_projects; $uid the caller. */
  const VISIBLE = (uid: string) => `(p.owner_id=${uid}
      OR EXISTS (SELECT 1 FROM mo_project_assignments pa
                  WHERE pa.project_id=p.id AND pa.user_id=${uid} AND pa.removed_at IS NULL)
      OR EXISTS (SELECT 1 FROM mo_deliverables vd
                  WHERE vd.project_id=p.id AND vd.deleted_at IS NULL AND vd.owner_id=${uid})
      OR EXISTS (SELECT 1 FROM mo_deliverables vd
                   JOIN mo_assignments va ON va.deliverable_id=vd.id
                                         AND NOT COALESCE(va.is_smc,false) AND va.status <> 'cancelled'
                   JOIN mo_assignment_users vau ON vau.assignment_id=va.id AND vau.user_id=${uid}
                  WHERE vd.project_id=p.id AND vd.deleted_at IS NULL))`;

  /* deliverableTeamIds(), as a fragment: is $uid the owner of `d`, or on a
     live crew row for it that also names the owner? */
  const ON_TEAM = (uid: string) => `(d.owner_id=${uid} OR EXISTS (
      SELECT 1 FROM mo_assignments ta JOIN mo_assignment_users tau ON tau.assignment_id=ta.id AND tau.user_id=${uid}
       WHERE ta.deliverable_id=d.id AND NOT COALESCE(ta.is_smc,false) AND ta.status <> 'cancelled'
         AND d.owner_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM mo_assignment_users tao WHERE tao.assignment_id=ta.id AND tao.user_id=d.owner_id)))`;

  // ── Capabilities ──────────────────────────────────────────────────────────
  async function capabilitiesOf(u: McpUser): Promise<{ caps: string[]; ai: AiUserContext; coordinator: boolean;
                                                       smcMember: boolean; smcManager: boolean; creatorRole: string | null }> {
    const ai = await k.buildAiUserContext(u);
    const caps = new Set<string>([...ai.capabilities]);
    const role = k.moRoleOf(u);
    const creatorRole = await k.creatorRoleOf(u);
    /* The Creator Network tools are an assistant over creator data, and the
       'creator' module is how an Admin switches that assistant off for one
       person (canUseCreatorAi). Honour the same switch here. */
    if (!(await k.canUseCreatorAi(u)))
      for (const c of ["creator.self", "creator.team", "creator.network"]) caps.delete(c);

    const coordinator = role ? await k.isCoordinator(u) : false;
    const smcMember = await k.isSmcMember(u);
    const smcManager = role ? await k.isSmcManager(u) : false;
    if (role) {
      const admin = role === "admin", lead = role === "team_lead";
      const crew = admin || u.team === "media";          // Media Crew proper; an SMC member is not
      caps.add("notifications.read");
      if (crew && await k.allowsModule(u, "projects")) {
        caps.add("projects.create");                      // POST /projects: Admin, TL, Coordinator, crew
        caps.add("projects.work");                        // owner/PM/lead — decided per project
        if (admin || lead || !coordinator) { caps.add("work.assign"); caps.add("work.submit"); }
      }
      if (admin || lead) { caps.add("review.decide"); caps.add("reports.review"); caps.add("leave.decide"); }
      caps.add("reports.write");                          // one's own task log: every member
      if (await k.allowsModule(u, "leave")) caps.add("leave.request");
      if (await k.allowsModule(u, "equipment")) {
        caps.add("equipment.book");
        if (await k.canManageEquipment(u)) caps.add("equipment.manage");
      }
      if (admin || coordinator) caps.add("requests.manage");
      if (smcManager) caps.add("smc.manage");
    }
    if (smcMember) caps.add("smc.member");
    /* Two things the Creator Network keeps apart, so two capabilities. A Team
       Lead READS their own teams' review queue; only a Creator Admin or a
       Nerve Admin passes a verdict — requireCreatorReviewer(), the review
       route's own guard. Offering a Team Lead the verdict tool would only
       ever end in that route's refusal. */
    if (caps.has("creator.team") && (isAdmin(u) || creatorRole === "creator_admin" || creatorRole === "team_lead"))
      caps.add("creator.review");
    if (caps.has("creator.team") && (isAdmin(u) || creatorRole === "creator_admin"))
      caps.add("creator.verdict");
    return { caps: [...caps].sort(), ai, coordinator, smcMember, smcManager, creatorRole };
  }

  /* The tools the in-app assistants already have (server/ai/tools). One is
     superseded here; one is the registry's single whitelisted mutation. */
  const REGISTRY_HIDDEN = new Set(["get_current_user"]);     // superseded by /mcp/context
  const REGISTRY_MUTATIONS = new Set(["creator_send_notification"]);

  // ── Who am I, and what may this connection do ─────────────────────────────
  /* The one MCP route that does not start with requireMedia(): a Creator
     Network member is not Media Crew and must still be able to learn that
     they are connected and what they hold. It returns only the caller's own
     standing, so there is nothing here to scope. */
  app.get(`${P}/mcp/context`, asyncHandler(async (req, res) => {
    const u = me(res);
    const role = k.moRoleOf(u);
    const { caps, coordinator, smcMember, smcManager, creatorRole } = await capabilitiesOf(u);
    if (!role && !creatorRole)
      return sendError(res, 403, "Connected applications are available to Media Ops only.");
    const [profile, duties, teams, policy] = await Promise.all([
      pool.query(`SELECT u.full_name, pr.designation FROM users u LEFT JOIN mo_user_profiles pr ON pr.user_id=u.id WHERE u.id=$1`, [u.id]),
      pool.query(
        `SELECT f.code FROM mo_user_duties d JOIN mo_duty_flags f ON f.id=d.duty_flag_id
          WHERE d.user_id=$1 AND f.is_active AND f.archived_at IS NULL ORDER BY f.code`, [u.id]),
      pool.query(
        `SELECT t.id, t.name, (t.lead_user_id=$1) AS is_lead FROM mo_teams t
          WHERE t.is_active AND t.archived_at IS NULL
            AND (t.lead_user_id=$1 OR EXISTS (SELECT 1 FROM mo_team_members tm WHERE tm.team_id=t.id AND tm.user_id=$1))
          ORDER BY t.name`, [u.id]),
      getMcpPolicy(),
    ]);
    const mcp = mcpOf(res);
    res.json({
      user: {
        id: u.id, name: profile.rows[0]?.full_name ?? u.full_name ?? null,
        designation: profile.rows[0]?.designation || null,
        // The Media Ops vocabulary — the one every rule in Nerve is written in.
        media_role: coordinator ? "coordinator" : role,
        platform_team: u.team,
      },
      duties: duties.rows.map((r) => String(r.code)),
      modules: role ? (isAdmin(u) ? ["*"] : await k.effectiveModules(u)) : [],
      teams: teams.rows.map((t) => ({ id: Number(t.id), name: String(t.name), is_lead: !!t.is_lead })),
      creator: creatorRole ? { role: creatorRole } : null,
      smc: { member: smcMember, manager: smcManager },
      capabilities: caps,
      connection: mcp
        ? { via: "mcp", client_id: mcp.clientId, client_name: mcp.clientName, scopes: mcp.scopes,
            expires_at: mcp.tokenExpiresAt, resource: mcp.resource }
        : { via: "session" },
      policy: { allowed_tools: policy.allowed_tools },
      today: k.nerveToday(), timezone: "Asia/Kolkata",
      /* ?registry=1 — the gateway's one call per request: who this is AND
         which of the existing assistant tools they hold. */
      ...((req.query as Record<string, string>).registry === "1"
        ? { registry_tools: k.aiRegistry.definitionsFor(await contextFor(u, caps))
              .filter((t) => !REGISTRY_HIDDEN.has(t.name))
              .map((t) => ({ name: t.name, description: t.description, parameters: t.parameters,
                             mutates: REGISTRY_MUTATIONS.has(t.name) })) }
        : {}),
    });
  }));

  // ── Reference data: the ids a write needs ─────────────────────────────────
  /* GET /lookups is the browser's version and carries every colleague's email
     for its people pickers. This one carries names of THINGS only. */
  app.get(`${P}/mcp/lookups`, asyncHandler(async (_req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    const live = (t: string, cols: string, order = "sort_order, id") =>
      pool.query(`SELECT ${cols} FROM ${t} WHERE is_active AND archived_at IS NULL ORDER BY ${order}`);
    const [ptypes, dtypes, tcats, ltypes, teams, years, units, wtypes] = await Promise.all([
      live("mo_project_types", "id, name"),
      live("mo_deliverable_types", "id, name, default_unit, review_exempt"),
      live("mo_task_categories", "id, name"),
      live("mo_leave_types", "id, name", "id"),
      pool.query(
        `SELECT t.id, t.name, lu.full_name AS lead_name FROM mo_teams t LEFT JOIN users lu ON lu.id=t.lead_user_id
          WHERE t.is_active AND t.archived_at IS NULL ORDER BY t.sort_order, t.name`),
      pool.query(`SELECT id, label, is_current FROM mo_academic_years WHERE archived_at IS NULL ORDER BY start_date DESC LIMIT 6`),
      pool.query(`SELECT id, name FROM mo_academic_units WHERE is_active AND archived_at IS NULL ORDER BY name LIMIT 300`),
      live("mo_work_types", "id, name, form_template"),
    ]);
    const idName = (rows: Array<Record<string, unknown>>) => rows.map((r) => ({ id: Number(r.id), name: String(r.name) }));
    res.json({
      project_types: idName(ptypes.rows),
      deliverable_types: dtypes.rows.map((r) => ({ id: Number(r.id), name: String(r.name),
        unit: r.default_unit ?? null, needs_review: !r.review_exempt })),
      task_categories: idName(tcats.rows),
      leave_types: idName(ltypes.rows),
      work_types: wtypes.rows.map((r) => ({ id: Number(r.id), name: String(r.name), kind: String(r.form_template) })),
      teams: teams.rows.map((r) => ({ id: Number(r.id), name: String(r.name), lead: r.lead_name ?? null })),
      academic_years: years.rows.map((r) => ({ id: Number(r.id), label: String(r.label), is_current: !!r.is_current })),
      academic_units: idName(units.rows),
      priorities: ["urgent", "high", "normal", "low"],
      project_statuses: ["proposed", "approved", "planning", "in_production", "in_review", "delivered",
                         "completed", "archived", "on_hold", "cancelled"],
      deliverable_statuses: ["not_started", "in_progress", "in_review", "changes_requested", "approved",
                             "delivered", "not_required", "cancelled"],
      leave_day_types: ["full", "half_morning", "half_afternoon"],
      today: k.nerveToday(),
    });
  }));

  // ── The existing read-tool registry (My Day, overdue, Creator Network) ────
  /* The in-app assistants already have a registry of capability-gated tools
     (server/ai/tools). Rather than rewrite them, a connected application runs
     the SAME tools through this pair of routes, as the caller, with the same
     capability check at execution and the same size and egress limits. */
  app.get(`${P}/mcp/registry-tools`, asyncHandler(async (_req, res) => {
    const u = me(res);
    const { caps } = await capabilitiesOf(u);
    const ctx = await contextFor(u, caps);
    res.json({ tools: k.aiRegistry.definitionsFor(ctx)
      .filter((t) => !REGISTRY_HIDDEN.has(t.name))
      .map((t) => ({ name: t.name, description: t.description, parameters: t.parameters,
                     mutates: REGISTRY_MUTATIONS.has(t.name) })) });
  }));

  /** The AI context, narrowed to the capabilities the MCP layer resolved. */
  async function contextFor(u: McpUser, caps: string[]): Promise<AiUserContext> {
    const ai = await k.buildAiUserContext(u);
    const kept = new Set([...ai.capabilities].filter((c) => caps.includes(c)));
    const creatorOff = !kept.has("creator.self");
    return { ...ai, capabilities: kept, ...(creatorOff ? { creatorScope: "none" as const, creatorTeamIds: [] } : {}) };
  }

  app.post(`${P}/mcp/registry-tools/:name`, asyncHandler(async (req, res) => {
    const u = me(res);
    const name = getSingleParam(req.params.name);
    const { caps } = await capabilitiesOf(u);
    const ctx = await contextFor(u, caps);
    const found = REGISTRY_HIDDEN.has(name) ? { ok: false as const } : k.aiRegistry.resolveFor(ctx, name);
    /* Unknown and not-permitted answer alike: a refusal is not a map of what exists. */
    if (!found.ok) return sendError(res, 404, "That tool is not available.");
    const mutates = REGISTRY_MUTATIONS.has(name);
    const mcp = mcpOf(res);
    if (mutates && mcp && !mcp.scopes.includes("nerve.media.write"))
      return res.status(403).json({ message: "This connection was not given permission to do that. Reconnect the application and allow it.",
                                    code: "insufficient_scope", scope: "nerve.media.write" });
    const parsed = found.tool.params.safeParse((req.body as Record<string, unknown> | null)?.arguments ?? {});
    if (!parsed.success) return sendError(res, 400, "Those arguments are not valid for this tool.");
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 30_000);
    try {
      const out = await found.tool.run(ctx, parsed.data as never, { requestId: mcp?.requestId ?? randomUUID(), signal: ac.signal });
      const bounded = boundToolResult(out.data, found.tool.limit?.maxRows, found.tool.limit?.maxBytes);
      const safe = prepareAiContextForProvider(name, bounded.value);
      const data = safe.value as Record<string, unknown> | null;
      /* The one mutation in the registry writes no trail of its own in the
         in-app assistant; through a connected application every change does. */
      if (mutates && data && data.executed === true)
        await k.audit(u, "creator.notification_sent", "creator_message", null, null,
          { recipients: Array.isArray(data.recipients) ? data.recipients.length : null,
            delivered: data.delivered ?? null }, req);
      res.json({ data: safe.value, truncated: !!(out.truncated || bounded.truncated),
                 note: out.note ?? bounded.note ?? null });
    } finally { clearTimeout(timer); }
  }));

  // ── Projects ──────────────────────────────────────────────────────────────
  const PROJECT_STATUSES = ["proposed", "approved", "planning", "in_production", "in_review", "delivered",
                            "completed", "archived", "on_hold", "cancelled"];

  app.get(`${P}/mcp/projects`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!(await k.requireModule(res, u, "projects"))) return;
    const q = req.query as Record<string, string | undefined>;
    const all = await seesAllProjects(u);
    /* $1 is the caller in every branch. Postgres refuses a parameter nothing
       refers to, and a department-wide caller needs no visibility clause, so
       the first condition names it harmlessly. */
    const where = ["p.deleted_at IS NULL", "$1::text IS NOT NULL"], params: unknown[] = [u.id];
    if (!all) where.push(VISIBLE("$1"));
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
    const text = (q.q ?? "").trim().slice(0, 120);
    if (text) add((n) => `(p.name ILIKE ${n} OR p.code ILIKE ${n})`, `%${text.replace(/[\\%_]/g, "\\$&")}%`);
    if (q.status) {
      const wanted = q.status.split(",").map((s) => s.trim()).filter((s) => PROJECT_STATUSES.includes(s));
      if (!wanted.length) return sendError(res, 400, "Unknown project status.");
      add((n) => `p.status = ANY(${n}::text[])`, wanted);
    } else if (q.include_closed !== "true") {
      // An unfiltered search means live work: finished and withdrawn projects are asked for by name.
      where.push(`p.status NOT IN ('archived','cancelled')`);
    }
    if (q.project_type_id) add((n) => `p.project_type_id=${n}`, Number(q.project_type_id) || 0);
    if (q.team_id) add((n) => `p.team_id=${n}`, Number(q.team_id) || 0);
    if (q.owner_id) add((n) => `p.owner_id=${n}`, q.owner_id === "me" ? u.id : String(q.owner_id));
    for (const key of ["from", "to"] as const)
      if (q[key] && !isDay(q[key])) return sendError(res, 400, `${key} must be a date, as YYYY-MM-DD.`);
    // A project is "in" a window when its run overlaps it.
    if (q.from) add((n) => `COALESCE(p.end_date, p.start_date) >= ${n}::date`, q.from);
    if (q.to) add((n) => `COALESCE(p.start_date, p.end_date) <= ${n}::date`, q.to);
    const limit = clampLimit(q.limit);
    const W = where.join(" AND ");
    const total = Number((await pool.query(`SELECT count(*)::int AS c FROM mo_projects p WHERE ${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `SELECT p.id, p.code, p.name, p.status, p.priority, ${D("p.start_date")} AS start_date, ${D("p.end_date")} AS end_date,
              p.start_time, p.end_time, p.venue, pt.name AS type_name, t.name AS team_name,
              p.owner_id, ou.full_name AS owner_name,
              (SELECT count(*) FROM mo_deliverables x WHERE x.project_id=p.id AND x.deleted_at IS NULL
                 AND x.status NOT IN ('not_required','cancelled'))::int AS deliverables_total,
              (SELECT count(*) FROM mo_deliverables x WHERE x.project_id=p.id AND x.deleted_at IS NULL
                 AND x.status IN ('approved','delivered'))::int AS deliverables_done
         FROM mo_projects p JOIN mo_project_types pt ON pt.id=p.project_type_id
         LEFT JOIN mo_teams t ON t.id=p.team_id LEFT JOIN users ou ON ou.id=p.owner_id
        WHERE ${W}
        ORDER BY (p.status IN ('completed','archived','cancelled')), p.start_date DESC NULLS LAST, p.id DESC
        LIMIT ${limit}`, params)).rows;
    res.json({
      scope: all ? "department" : "own_projects", total, truncated: total > rows.length,
      projects: rows.map((r) => ({
        id: Number(r.id), code: r.code, name: r.name, status: r.status, priority: r.priority,
        type: r.type_name, team: r.team_name ?? null, owner: person(r.owner_id, r.owner_name),
        start_date: r.start_date, end_date: r.end_date, start_time: r.start_time ?? null, end_time: r.end_time ?? null,
        venue: r.venue ?? null, deliverables: { total: r.deliverables_total, done: r.deliverables_done },
      })),
    });
  }));

  app.get(`${P}/mcp/projects/:id`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    const id = parseInt(getSingleParam(req.params.id), 10);
    /* Not there and not yours answer alike, in that order: the row is read
       only to be shaped, never to decide what the refusal says. */
    if (!id || !(await k.seesProject(u, id))) return sendError(res, 404, "Project not found.");
    const p = (await pool.query(
      `SELECT p.*, ${D("p.start_date")} AS start_d, ${D("p.end_date")} AS end_d, pt.name AS type_name, t.name AS team_name,
              ou.full_name AS owner_name, cu.full_name AS created_by_name, ay.label AS academic_year, au.name AS academic_unit
         FROM mo_projects p JOIN mo_project_types pt ON pt.id=p.project_type_id
         LEFT JOIN mo_teams t ON t.id=p.team_id LEFT JOIN users ou ON ou.id=p.owner_id
         LEFT JOIN users cu ON cu.id=p.created_by LEFT JOIN mo_academic_years ay ON ay.id=p.academic_year_id
         LEFT JOIN mo_academic_units au ON au.id=p.academic_unit_id
        WHERE p.id=$1 AND p.deleted_at IS NULL`, [id])).rows[0];
    if (!p) return sendError(res, 404, "Project not found.");
    const [crew, dels, shoots, blockers, manage, assign] = await Promise.all([
      pool.query(
        `SELECT pa.user_id, us.full_name, pa.is_project_manager, pr.designation
           FROM mo_project_assignments pa JOIN users us ON us.id=pa.user_id
           LEFT JOIN mo_user_profiles pr ON pr.user_id=pa.user_id
          WHERE pa.project_id=$1 AND pa.removed_at IS NULL ORDER BY pa.is_project_manager DESC, us.full_name`, [id]),
      pool.query(
        `SELECT d.id, d.title, d.status, d.approval_status, d.dispatch_status, d.priority, d.event_day,
                ${D("d.due_date")} AS due_date, ${D("d.scheduled_date")} AS scheduled_date,
                dt.name AS type_name, d.owner_id, ou.full_name AS owner_name,
                (SELECT max(v.version_no) FROM mo_deliverable_versions v WHERE v.deliverable_id=d.id) AS latest_version
           FROM mo_deliverables d JOIN mo_deliverable_types dt ON dt.id=d.deliverable_type_id
           LEFT JOIN users ou ON ou.id=d.owner_id
          WHERE d.project_id=$1 AND d.deleted_at IS NULL ORDER BY d.event_day NULLS LAST, d.due_date NULLS LAST, d.id LIMIT 100`, [id]),
      pool.query(
        `SELECT id, title, ${D("shoot_date")} AS shoot_date, call_time, end_time, location, status
           FROM mo_shoots WHERE project_id=$1 AND deleted_at IS NULL ORDER BY shoot_date, id LIMIT 50`, [id]),
      k.projectClosureBlockers(id), k.canManageProject(u, id), k.canAssignOnProject(u, id),
    ]);
    res.json({
      project: {
        id: Number(p.id), code: p.code, name: p.name, status: p.status, priority: p.priority,
        type: p.type_name, team: p.team_id ? { id: Number(p.team_id), name: p.team_name } : null,
        owner: person(p.owner_id, p.owner_name), created_by: person(p.created_by, p.created_by_name),
        start_date: p.start_d, end_date: p.end_d, start_time: p.start_time ?? null, end_time: p.end_time ?? null,
        venue: p.venue ?? null, academic_year: p.academic_year ?? null, academic_unit: p.academic_unit ?? null,
        source: p.source, description: untrusted(p.description),
      },
      crew: crew.rows.map((r) => ({ id: String(r.user_id), name: r.full_name, designation: r.designation || null,
                                    is_project_manager: !!r.is_project_manager })),
      deliverables: dels.rows.map((r) => ({
        id: Number(r.id), title: r.title, type: r.type_name, owner: person(r.owner_id, r.owner_name),
        status: r.status, approval_status: r.approval_status, dispatch_status: r.dispatch_status,
        priority: r.priority, due_date: r.due_date, scheduled_date: r.scheduled_date,
        event_day: num(r.event_day), latest_version: num(r.latest_version),
      })),
      shoots: shoots.rows.map((r) => ({ id: Number(r.id), title: r.title, date: r.shoot_date,
        call_time: r.call_time ?? null, end_time: r.end_time ?? null, location: r.location ?? null, status: r.status })),
      // What still holds the project open, in Nerve's own words.
      closure_blockers: blockers,
      you_can: { manage: manage, assign: assign, approve_as_reviewer: isAdmin(u) || isTL(u) },
    });
  }));

  // ── Deliverables ──────────────────────────────────────────────────────────
  const DELIVERABLE_STATUSES = ["not_started", "in_progress", "in_review", "changes_requested", "approved",
                                "delivered", "not_required", "cancelled"];

  app.get(`${P}/mcp/deliverables`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!(await k.requireModule(res, u, "projects"))) return;
    const q = req.query as Record<string, string | undefined>;
    const all = await seesAllProjects(u);
    /* $1 is the caller, $2 is today. Both are named in the WHERE itself, so
       the count and the page query each refer to every parameter they are
       handed — Postgres refuses one that nothing mentions. */
    const where = ["d.deleted_at IS NULL", "p.deleted_at IS NULL", "$1::text IS NOT NULL", "$2::date IS NOT NULL"];
    const params: unknown[] = [u.id, k.nerveToday()];
    const today = "$2::date";
    if (!all) where.push(VISIBLE("$1"));
    const add = (sql: (n: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
    const text = (q.q ?? "").trim().slice(0, 120);
    if (text) add((n) => `(d.title ILIKE ${n} OR p.name ILIKE ${n} OR p.code ILIKE ${n})`, `%${text.replace(/[\\%_]/g, "\\$&")}%`);
    if (q.project_id) add((n) => `d.project_id=${n}`, Number(q.project_id) || 0);
    if (q.owner_id === "me" || q.mine === "true") where.push(ON_TEAM("$1"));
    else if (q.owner_id === "unassigned") where.push(`d.owner_id IS NULL`);
    else if (q.owner_id) add((n) => `d.owner_id=${n}`, String(q.owner_id));
    if (q.status) {
      const wanted = q.status.split(",").map((s) => s.trim()).filter((s) => DELIVERABLE_STATUSES.includes(s));
      if (!wanted.length) return sendError(res, 400, "Unknown deliverable status.");
      add((n) => `d.status = ANY(${n}::text[])`, wanted);
    } else if (q.include_closed !== "true") where.push(`d.status NOT IN ('not_required','cancelled')`);
    for (const key of ["due_from", "due_to"] as const)
      if (q[key] && !isDay(q[key])) return sendError(res, 400, `${key} must be a date, as YYYY-MM-DD.`);
    if (q.due_from) add((n) => `d.due_date >= ${n}::date`, q.due_from);
    if (q.due_to) add((n) => `d.due_date <= ${n}::date`, q.due_to);
    // The same "overdue" the automations use: past due and not yet out of the owner's hands.
    if (q.overdue_only === "true")
      where.push(`d.due_date < ${today} AND d.status NOT IN ('approved','delivered','not_required','cancelled')`);
    const limit = clampLimit(q.limit);
    const W = where.join(" AND ");
    const FROM = `FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id`;
    const total = Number((await pool.query(`SELECT count(*)::int AS c ${FROM} WHERE ${W}`, params)).rows[0].c);
    const rows = (await pool.query(
      `SELECT d.id, d.title, d.status, d.approval_status, d.dispatch_status, d.priority, d.event_day,
              ${D("d.due_date")} AS due_date, ${D("d.scheduled_date")} AS scheduled_date,
              dt.name AS type_name, d.owner_id, ou.full_name AS owner_name, p.id AS project_id, p.code, p.name AS project_name,
              CASE WHEN d.due_date < ${today} AND d.status NOT IN ('approved','delivered','not_required','cancelled')
                   THEN (${today} - d.due_date) END AS days_overdue
         ${FROM} JOIN mo_deliverable_types dt ON dt.id=d.deliverable_type_id LEFT JOIN users ou ON ou.id=d.owner_id
        WHERE ${W} ORDER BY d.due_date NULLS LAST, d.id LIMIT ${limit}`, params)).rows;
    res.json({
      scope: all ? "department" : "own_projects", total, truncated: total > rows.length,
      deliverables: rows.map((r) => ({
        id: Number(r.id), title: r.title, type: r.type_name,
        project: { id: Number(r.project_id), code: r.code, name: r.project_name },
        owner: person(r.owner_id, r.owner_name), owned_by_me: String(r.owner_id ?? "") === u.id,
        status: r.status, approval_status: r.approval_status, dispatch_status: r.dispatch_status,
        priority: r.priority, due_date: r.due_date, scheduled_date: r.scheduled_date,
        event_day: num(r.event_day), days_overdue: num(r.days_overdue),
      })),
    });
  }));

  app.get(`${P}/mcp/deliverables/:id`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    const id = parseInt(getSingleParam(req.params.id), 10);
    const d = id ? (await pool.query(
      `SELECT d.*, dt.name AS type_name, dt.review_exempt, ${D("d.due_date")} AS due_d, ${D("d.scheduled_date")} AS sched_d,
              ${D("d.completed_at")} AS completed_d, ou.full_name AS owner_name, p.code, p.name AS project_name,
              du.full_name AS delivered_by_name, au.full_name AS approved_by_name, xu.full_name AS dispatched_by_name
         FROM mo_deliverables d JOIN mo_deliverable_types dt ON dt.id=d.deliverable_type_id
         JOIN mo_projects p ON p.id=d.project_id AND p.deleted_at IS NULL
         LEFT JOIN users ou ON ou.id=d.owner_id LEFT JOIN users du ON du.id=d.delivered_by
         LEFT JOIN users au ON au.id=d.approved_by LEFT JOIN users xu ON xu.id=d.dispatched_by
        WHERE d.id=$1 AND d.deleted_at IS NULL`, [id])).rows[0] : null;
    if (!d || !(await k.seesProject(u, Number(d.project_id)))) return sendError(res, 404, "Deliverable not found.");
    const [versions, teamIds, links] = await Promise.all([
      pool.query(
        `SELECT v.version_no, v.drive_url, v.note, v.submitted_by, su.full_name AS submitted_by_name, v.submitted_at,
                v.review_status, v.reviewed_by, ru.full_name AS reviewed_by_name, v.reviewed_at, v.review_comment
           FROM mo_deliverable_versions v LEFT JOIN users su ON su.id=v.submitted_by LEFT JOIN users ru ON ru.id=v.reviewed_by
          WHERE v.deliverable_id=$1 ORDER BY v.version_no DESC LIMIT 20`, [id]),
      k.deliverableTeamIds(id),
      pool.query(
        `SELECT label, url, validation_status FROM mo_drive_links
          WHERE entity_type='deliverable' AND entity_id=$1 ORDER BY added_at DESC LIMIT 20`, [id]),
    ]);
    const team = teamIds.size
      ? (await pool.query(`SELECT id, full_name FROM users WHERE id = ANY($1::text[]) ORDER BY full_name`, [[...teamIds]])).rows
      : [];
    const onTeam = teamIds.has(u.id);
    const leads = await k.leadsProjectOrAdmin(u, Number(d.project_id));
    const latest = versions.rows[0];
    const reviewRefused = await k.reviewerRefusal(u, d);
    const deliverRefused = await k.deliverRefusal(d);
    res.json({
      deliverable: {
        id: Number(d.id), title: d.title, type: d.type_name, needs_review: !d.review_exempt,
        project: { id: Number(d.project_id), code: d.code, name: d.project_name },
        owner: person(d.owner_id, d.owner_name),
        team: team.map((t) => ({ id: String(t.id), name: t.full_name })),
        status: d.status, approval_status: d.approval_status, dispatch_status: d.dispatch_status,
        priority: d.priority, due_date: d.due_d, scheduled_date: d.sched_d, completed_on: d.completed_d,
        event_day: num(d.event_day), estimated_hours: num(d.estimated_hours),
        spec_notes: untrusted(d.spec_notes),
        delivered_by: person(d.delivered_by, d.delivered_by_name),
        signed_off_by: d.approval_status === "pending" ? null : person(d.approved_by, d.approved_by_name),
        dispatch: d.dispatch_status === "none" ? null : {
          status: d.dispatch_status, recipient: untrusted(d.dispatch_recipient, 300),
          by: person(d.dispatched_by, d.dispatched_by_name), at: d.dispatched_at ?? null },
      },
      versions: versions.rows.map((v) => ({
        version: Number(v.version_no),
        // A stored link, not a checked one: Nerve does not verify Drive links.
        drive_url: v.drive_url ?? null, link_verified: false,
        note: untrusted(v.note), submitted_by: person(v.submitted_by, v.submitted_by_name), submitted_at: v.submitted_at,
        review_status: v.review_status, reviewed_by: person(v.reviewed_by, v.reviewed_by_name),
        reviewed_at: v.reviewed_at ?? null, review_comment: untrusted(v.review_comment),
      })),
      links: links.rows.map((l) => ({ label: l.label ?? null, url: l.url, link_verified: l.validation_status === "ok" })),
      /* What THIS caller may do next, by the rules the write routes enforce.
         Advisory — the route decides — but it saves a refused attempt. */
      you_can: {
        submit_version: (onTeam || leads)
          && ["not_started", "in_progress", "in_review", "changes_requested"].includes(String(d.status)),
        review: !reviewRefused && !!latest && latest.review_status === "pending"
          && String(latest.submitted_by ?? "") !== u.id && !["delivered", "cancelled", "not_required"].includes(String(d.status)),
        mark_delivered: (onTeam || leads) && !deliverRefused,
        sign_off: !reviewRefused && d.status === "delivered" && String(d.delivered_by ?? "") !== u.id,
        assign: await k.canAssignOnProject(u, Number(d.project_id)),
      },
      not_ready_to_deliver_because: (onTeam || leads) ? deliverRefused : null,
    });
  }));

  // ── What is waiting for MY decision ───────────────────────────────────────
  /* The browser works this out from /state (reviewQueueCount, myApprovalQueue).
     Here it is computed with the write routes' own exclusions, so nothing is
     listed that the caller would then be refused: never work they are on,
     never a version they submitted, never a hand-over they made themselves. */
  app.get(`${P}/mcp/reviews/pending`, asyncHandler(async (_req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    const reviewer = isAdmin(u) || isTL(u);
    const out: Record<string, unknown> = { reviewer };
    if (!reviewer) {
      // Not a reviewer: the honest answer is an empty queue, not a refusal.
      return res.json({ ...out, versions_to_review: [], delivered_to_sign_off: [], daily_reports: [], leave_requests: [], total: 0 });
    }
    const [versions, signoffs, reports, leave] = await Promise.all([
      pool.query(
        `SELECT d.id, d.title, p.id AS project_id, p.code, p.name AS project_name, v.version_no, v.submitted_at,
                su.full_name AS submitted_by_name, v.submitted_by, ${D("d.due_date")} AS due_date
           FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id AND p.deleted_at IS NULL
           JOIN LATERAL (SELECT * FROM mo_deliverable_versions x WHERE x.deliverable_id=d.id
                          ORDER BY x.version_no DESC LIMIT 1) v ON true
           LEFT JOIN users su ON su.id=v.submitted_by
          WHERE d.deleted_at IS NULL AND d.status='in_review' AND v.review_status='pending'
            AND v.submitted_by IS DISTINCT FROM $1 AND NOT ${ON_TEAM("$1")}
          ORDER BY v.submitted_at LIMIT 50`, [u.id]),
      pool.query(
        `SELECT d.id, d.title, p.id AS project_id, p.code, p.name AS project_name, ${D("d.completed_at")} AS delivered_on,
                du.full_name AS delivered_by_name, d.delivered_by
           FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id AND p.deleted_at IS NULL
           LEFT JOIN users du ON du.id=d.delivered_by
          WHERE d.deleted_at IS NULL AND d.status='delivered' AND d.approval_status='pending'
            AND d.delivered_by IS DISTINCT FROM $1 AND NOT ${ON_TEAM("$1")}
          ORDER BY d.completed_at NULLS LAST, d.id LIMIT 50`, [u.id]),
      (await k.allowsModule(u, "reports"))
        ? pool.query(
          `SELECT r.id, r.user_id, us.full_name, ${D("r.report_date")} AS report_date, r.status, r.total_minutes, r.flagged_reason
             FROM mo_daily_reports r JOIN users us ON us.id=r.user_id
            WHERE r.status IN ('flagged','submitted') AND r.user_id <> $1
            ORDER BY (r.status='flagged') DESC, r.report_date LIMIT 50`, [u.id])
        : Promise.resolve({ rows: [] as Array<Record<string, unknown>> }),
      pool.query(
        `SELECT l.id, l.user_id, us.full_name, lt.name AS type_name, ${D("l.starts_on")} AS starts_on,
                ${D("l.ends_on")} AS ends_on, l.day_type
           FROM mo_leave_requests l JOIN users us ON us.id=l.user_id JOIN mo_leave_types lt ON lt.id=l.leave_type_id
          WHERE l.status='pending' ORDER BY l.starts_on LIMIT 100`),
    ]);
    // Leave goes through the same authority check the decision route makes.
    const decidable: Array<Record<string, unknown>> = [];
    for (const l of leave.rows)
      if ((await k.canDecideLeaveFor(u, String(l.user_id))) === null) decidable.push(l);
    const body = {
      ...out,
      versions_to_review: versions.rows.map((r) => ({
        deliverable_id: Number(r.id), title: r.title, project: { id: Number(r.project_id), code: r.code, name: r.project_name },
        version: Number(r.version_no), submitted_by: person(r.submitted_by, r.submitted_by_name),
        submitted_at: r.submitted_at, due_date: r.due_date })),
      delivered_to_sign_off: signoffs.rows.map((r) => ({
        deliverable_id: Number(r.id), title: r.title, project: { id: Number(r.project_id), code: r.code, name: r.project_name },
        delivered_by: person(r.delivered_by, r.delivered_by_name), delivered_on: r.delivered_on })),
      daily_reports: reports.rows.map((r) => ({
        report_id: Number(r.id), person: person(r.user_id, r.full_name), date: r.report_date, status: r.status,
        logged_minutes: Number(r.total_minutes), flagged_because: r.flagged_reason ?? null })),
      leave_requests: decidable.slice(0, 50).map((r) => ({
        leave_id: Number(r.id), person: person(r.user_id, r.full_name), type: r.type_name,
        starts_on: r.starts_on, ends_on: r.ends_on, day_type: r.day_type })),
    };
    res.json({ ...body, total: body.versions_to_review.length + body.delivered_to_sign_off.length
                              + body.daily_reports.length + body.leave_requests.length });
  }));

  // ── People and teams ──────────────────────────────────────────────────────
  /* GET /api/users returns every account on the platform with its email and
     mobile number. This is the Media Crew only, by name and role — enough to
     pick someone, and nothing that reaches them outside Nerve. */
  const MEDIA_PEOPLE = `
    SELECT u.id, u.full_name, u.role, pr.designation, COALESCE(pr.mo_role,'') AS mo_role,
           (SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'is_lead', t.lead_user_id=u.id) ORDER BY t.name)
              FROM mo_teams t WHERE t.is_active AND t.archived_at IS NULL
               AND (t.lead_user_id=u.id OR EXISTS (SELECT 1 FROM mo_team_members tm WHERE tm.team_id=t.id AND tm.user_id=u.id))) AS teams
      FROM users u LEFT JOIN mo_user_profiles pr ON pr.user_id=u.id
     WHERE u.team='media' AND COALESCE(u.status,'active')='active'`;
  const roleLabel = (r: Record<string, unknown>) =>
    r.mo_role === "coordinator" ? "coordinator"
      : (r.role === "admin" || r.role === "super_admin") ? "admin" : r.role === "sub_admin" ? "team_lead" : "employee";
  const shapePerson = (r: Record<string, unknown>) => ({
    id: String(r.id), name: r.full_name, designation: r.designation || null, role: roleLabel(r),
    teams: Array.isArray(r.teams) ? (r.teams as Array<Record<string, unknown>>).map((t) =>
      ({ id: Number(t.id), name: String(t.name), is_lead: !!t.is_lead })) : [],
  });

  app.get(`${P}/mcp/people`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!isAdmin(u) && u.team !== "media") return sendError(res, 403, "The crew directory is for Media Crew.");
    const q = req.query as Record<string, string | undefined>;
    const params: unknown[] = []; let extra = "";
    const text = (q.q ?? "").trim().slice(0, 80);
    if (text) { params.push(`%${text.replace(/[\\%_]/g, "\\$&")}%`); extra += ` AND (u.full_name ILIKE $${params.length} OR pr.designation ILIKE $${params.length})`; }
    if (q.team_id) {
      params.push(Number(q.team_id) || 0);
      extra += ` AND (EXISTS (SELECT 1 FROM mo_team_members tm WHERE tm.team_id=$${params.length} AND tm.user_id=u.id)
                   OR EXISTS (SELECT 1 FROM mo_teams tl WHERE tl.id=$${params.length} AND tl.lead_user_id=u.id))`;
    }
    const limit = clampLimit(q.limit, 50, 100);
    const rows = (await pool.query(`${MEDIA_PEOPLE}${extra} ORDER BY u.full_name LIMIT ${limit + 1}`, params)).rows;
    res.json({ people: rows.slice(0, limit).map(shapePerson), truncated: rows.length > limit });
  }));

  app.get(`${P}/mcp/people/:id`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    const raw = getSingleParam(req.params.id);
    const id = raw === "me" ? u.id : raw;
    // Somebody else's workload is a lead's or an Admin's to read (CAPS team.workload).
    if (id !== u.id && !(isAdmin(u) || isTL(u))) return sendError(res, 404, "Person not found.");
    const r = (await pool.query(`${MEDIA_PEOPLE} AND u.id=$1`, [id])).rows[0];
    if (!r) return sendError(res, 404, "Person not found.");
    const today = k.nerveToday();
    const [duties, load, leave] = await Promise.all([
      pool.query(
        `SELECT f.code, f.name FROM mo_user_duties d JOIN mo_duty_flags f ON f.id=d.duty_flag_id
          WHERE d.user_id=$1 AND f.is_active AND f.archived_at IS NULL ORDER BY f.name`, [id]),
      pool.query(
        `SELECT count(*) FILTER (WHERE d.status IN ('not_started','in_progress','changes_requested'))::int AS open,
                count(*) FILTER (WHERE d.status='in_review')::int AS in_review,
                count(*) FILTER (WHERE d.due_date < $2::date AND d.status IN ('not_started','in_progress','in_review','changes_requested'))::int AS overdue
           FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id AND p.deleted_at IS NULL
          WHERE d.deleted_at IS NULL AND d.owner_id=$1`, [id, today]),
      pool.query(
        `SELECT ${D("starts_on")} AS starts_on, ${D("ends_on")} AS ends_on, day_type FROM mo_leave_requests
          WHERE user_id=$1 AND status='approved' AND ends_on >= $2::date ORDER BY starts_on LIMIT 5`, [id, today]),
    ]);
    res.json({
      person: shapePerson(r), duties: duties.rows.map((d) => ({ code: d.code, name: d.name })),
      workload: { open_deliverables: load.rows[0].open, in_review: load.rows[0].in_review, overdue: load.rows[0].overdue },
      upcoming_approved_leave: leave.rows,
    });
  }));

  app.get(`${P}/mcp/teams`, asyncHandler(async (_req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!isAdmin(u) && u.team !== "media") return sendError(res, 403, "Teams are for Media Crew.");
    const rows = (await pool.query(
      `SELECT t.id, t.name, t.description, t.lead_user_id, lu.full_name AS lead_name,
              (SELECT count(*) FROM mo_team_members tm JOIN users mu ON mu.id=tm.user_id AND COALESCE(mu.status,'active')='active'
                WHERE tm.team_id=t.id)::int AS members
         FROM mo_teams t LEFT JOIN users lu ON lu.id=t.lead_user_id
        WHERE t.is_active AND t.archived_at IS NULL ORDER BY t.sort_order, t.name`)).rows;
    res.json({ teams: rows.map((r) => ({ id: Number(r.id), name: r.name, description: r.description || null,
                                         lead: person(r.lead_user_id, r.lead_name), members: r.members })) });
  }));

  app.get(`${P}/mcp/teams/:id`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!isAdmin(u) && u.team !== "media") return sendError(res, 403, "Teams are for Media Crew.");
    const id = parseInt(getSingleParam(req.params.id), 10);
    const t = id ? (await pool.query(
      `SELECT t.id, t.name, t.description, t.lead_user_id, lu.full_name AS lead_name
         FROM mo_teams t LEFT JOIN users lu ON lu.id=t.lead_user_id
        WHERE t.id=$1 AND t.is_active AND t.archived_at IS NULL`, [id])).rows[0] : null;
    if (!t) return sendError(res, 404, "Team not found.");
    const members = (await pool.query(
      `SELECT u.id, u.full_name, pr.designation FROM mo_team_members tm JOIN users u ON u.id=tm.user_id
         LEFT JOIN mo_user_profiles pr ON pr.user_id=u.id
        WHERE tm.team_id=$1 AND COALESCE(u.status,'active')='active' ORDER BY u.full_name`, [id])).rows;
    res.json({ team: { id: Number(t.id), name: t.name, description: t.description || null, lead: person(t.lead_user_id, t.lead_name) },
               members: members.map((m) => ({ id: String(m.id), name: m.full_name, designation: m.designation || null })) });
  }));

  /* Open work per person. Team Lead and Admin only, and only with the Team
     module — the same pair the AI context calls team.read. */
  app.get(`${P}/mcp/workload`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!(isAdmin(u) || isTL(u))) return sendError(res, 403, "Team Lead or Admin only.");
    if (!(await k.requireModule(res, u, "team"))) return;
    const q = req.query as Record<string, string | undefined>;
    const params: unknown[] = [k.nerveToday()]; let extra = "";
    if (q.team_id) {
      params.push(Number(q.team_id) || 0);
      extra = ` AND (EXISTS (SELECT 1 FROM mo_team_members tm WHERE tm.team_id=$2 AND tm.user_id=u.id)
                  OR EXISTS (SELECT 1 FROM mo_teams tl WHERE tl.id=$2 AND tl.lead_user_id=u.id))`;
    }
    const rows = (await pool.query(
      `SELECT u.id, u.full_name, pr.designation,
              (SELECT count(*) FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id AND p.deleted_at IS NULL
                WHERE d.deleted_at IS NULL AND d.owner_id=u.id AND d.status IN ('not_started','in_progress','changes_requested'))::int AS open,
              (SELECT count(*) FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id AND p.deleted_at IS NULL
                WHERE d.deleted_at IS NULL AND d.owner_id=u.id AND d.status='in_review')::int AS in_review,
              (SELECT count(*) FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id AND p.deleted_at IS NULL
                WHERE d.deleted_at IS NULL AND d.owner_id=u.id AND d.due_date < $1::date
                  AND d.status IN ('not_started','in_progress','in_review','changes_requested'))::int AS overdue,
              EXISTS (SELECT 1 FROM mo_leave_requests l WHERE l.user_id=u.id AND l.status='approved'
                       AND $1::date BETWEEN l.starts_on AND l.ends_on) AS on_leave_today
         FROM users u LEFT JOIN mo_user_profiles pr ON pr.user_id=u.id
        WHERE u.team='media' AND COALESCE(u.status,'active')='active'${extra}
        ORDER BY open DESC, u.full_name LIMIT 100`, params)).rows;
    res.json({ as_of: params[0], members: rows.map((r) => ({
      id: String(r.id), name: r.full_name, designation: r.designation || null,
      open_deliverables: r.open, in_review: r.in_review, overdue: r.overdue, on_leave_today: !!r.on_leave_today })) });
  }));

  // ── My daily report ───────────────────────────────────────────────────────
  /* GET /reports creates a draft as a side effect of being read, which is
     right for the page that is about to fill it in and wrong for a question.
     This reads, and only reads. Always the caller's own. */
  app.get(`${P}/mcp/reports/mine`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    const q = req.query as Record<string, string | undefined>;
    const date = q.date ?? k.nerveToday();
    if (!isDay(date)) return sendError(res, 400, "date must be a date, as YYYY-MM-DD.");
    const r = (await pool.query(
      `SELECT id, status, total_minutes, submitted_at, review_comment, flagged_reason
         FROM mo_daily_reports WHERE user_id=$1 AND report_date=$2::date`, [u.id, date])).rows[0];
    if (!r) return res.json({ date, report: null, tasks: [] });
    const tasks = (await pool.query(
      `SELECT t.id, t.description, t.start_time, t.end_time, t.minutes, t.status, t.blocker_note, t.quantity, t.unit,
              t.project_id, p.code, p.name AS project_name, t.deliverable_id, d.title AS deliverable_title, c.name AS category
         FROM mo_report_tasks t LEFT JOIN mo_projects p ON p.id=t.project_id
         LEFT JOIN mo_deliverables d ON d.id=t.deliverable_id LEFT JOIN mo_task_categories c ON c.id=t.task_category_id
        WHERE t.daily_report_id=$1 ORDER BY t.sort_order, t.start_time`, [r.id])).rows;
    res.json({
      date,
      report: { id: Number(r.id), status: r.status, logged_minutes: Number(r.total_minutes),
                submitted_at: r.submitted_at ?? null, review_comment: untrusted(r.review_comment),
                flagged_because: r.flagged_reason ?? null,
                can_submit: ["draft", "returned"].includes(String(r.status)) && tasks.length > 0 },
      tasks: tasks.map((t) => ({
        id: Number(t.id), description: untrusted(t.description, 500), start_time: t.start_time, end_time: t.end_time,
        minutes: Number(t.minutes), status: t.status, blocker: untrusted(t.blocker_note, 300),
        quantity: num(t.quantity), unit: t.unit ?? null, category: t.category ?? null,
        project: t.project_id ? { id: Number(t.project_id), code: t.code, name: t.project_name } : null,
        deliverable: t.deliverable_id ? { id: Number(t.deliverable_id), title: t.deliverable_title } : null })),
    });
  }));

  /* One submitted report, for the person who has to decide it. Team Lead and
     Admin, as the review route itself requires. */
  app.get(`${P}/mcp/reports/queue`, asyncHandler(async (req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!(isAdmin(u) || isTL(u))) return sendError(res, 403, "Team Lead or Admin only.");
    if (!(await k.requireModule(res, u, "reports"))) return;
    const q = req.query as Record<string, string | undefined>;
    const reportId = Number(q.report_id) || 0;
    if (!reportId) return sendError(res, 400, "report_id is required.");
    const r = (await pool.query(
      `SELECT r.id, r.user_id, us.full_name, ${D("r.report_date")} AS report_date, r.status, r.total_minutes,
              r.note, r.flagged_reason, r.edited_after_submit
         FROM mo_daily_reports r JOIN users us ON us.id=r.user_id WHERE r.id=$1`, [reportId])).rows[0];
    if (!r) return sendError(res, 404, "Report not found.");
    const tasks = (await pool.query(
      `SELECT t.description, t.start_time, t.end_time, t.minutes, t.status, p.name AS project_name, d.title AS deliverable_title
         FROM mo_report_tasks t LEFT JOIN mo_projects p ON p.id=t.project_id LEFT JOIN mo_deliverables d ON d.id=t.deliverable_id
        WHERE t.daily_report_id=$1 ORDER BY t.sort_order, t.start_time LIMIT 60`, [reportId])).rows;
    res.json({
      report: { id: Number(r.id), person: person(r.user_id, r.full_name), date: r.report_date, status: r.status,
                logged_minutes: Number(r.total_minutes), note: untrusted(r.note), flagged_because: r.flagged_reason ?? null,
                edited_after_submit: !!r.edited_after_submit },
      tasks: tasks.map((t) => ({ description: untrusted(t.description, 500), start_time: t.start_time, end_time: t.end_time,
        minutes: Number(t.minutes), status: t.status, project: t.project_name ?? null, deliverable: t.deliverable_title ?? null })),
    });
  }));

  // ── Leave ─────────────────────────────────────────────────────────────────
  app.get(`${P}/mcp/leave`, asyncHandler(async (_req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!(await k.requireModule(res, u, "leave"))) return;
    const mine = (await pool.query(
      `SELECT l.id, lt.name AS type_name, ${D("l.starts_on")} AS starts_on, ${D("l.ends_on")} AS ends_on, l.day_type,
              l.status, l.reason, l.decision_note, du.full_name AS decided_by_name
         FROM mo_leave_requests l JOIN mo_leave_types lt ON lt.id=l.leave_type_id LEFT JOIN users du ON du.id=l.decided_by
        WHERE l.user_id=$1 ORDER BY l.starts_on DESC LIMIT 20`, [u.id])).rows;
    res.json({
      my_requests: mine.map((r) => ({
        id: Number(r.id), type: r.type_name, starts_on: r.starts_on, ends_on: r.ends_on, day_type: r.day_type,
        status: r.status, reason: untrusted(r.reason, 500), decided_by: r.decided_by_name ?? null,
        decision_note: untrusted(r.decision_note, 500), can_cancel: r.status === "pending" })),
    });
  }));

  // ── One screen of "where things stand" ────────────────────────────────────
  app.get(`${P}/mcp/dashboard`, asyncHandler(async (_req, res) => {
    const u = k.requireMedia(res); if (!u) return;
    if (!(await k.requireModule(res, u, "projects"))) return;
    const today = k.nerveToday();
    const all = await seesAllProjects(u);
    const scope = all ? "" : ` AND ${VISIBLE("$1")}`;
    const [projects, dels] = await Promise.all([
      pool.query(
        `SELECT p.status, count(*)::int AS n FROM mo_projects p
          WHERE p.deleted_at IS NULL AND p.status NOT IN ('archived','cancelled') AND ($1::text IS NOT NULL)${scope}
          GROUP BY p.status`, [u.id]),
      pool.query(
        `SELECT count(*) FILTER (WHERE d.status IN ('not_started','in_progress','changes_requested'))::int AS open,
                count(*) FILTER (WHERE d.status='in_review')::int AS in_review,
                count(*) FILTER (WHERE d.due_date < $2::date AND d.status IN ('not_started','in_progress','in_review','changes_requested'))::int AS overdue,
                count(*) FILTER (WHERE d.due_date BETWEEN $2::date AND $2::date + 7
                                   AND d.status IN ('not_started','in_progress','in_review','changes_requested'))::int AS due_in_7_days,
                count(*) FILTER (WHERE d.dispatch_status='queued')::int AS waiting_for_dispatch,
                count(*) FILTER (WHERE d.status='delivered' AND d.approval_status='pending')::int AS waiting_for_sign_off
           FROM mo_deliverables d JOIN mo_projects p ON p.id=d.project_id
          WHERE d.deleted_at IS NULL AND p.deleted_at IS NULL AND p.status NOT IN ('archived','cancelled')
            AND $1::text IS NOT NULL${scope}`, [u.id, today]),
    ]);
    res.json({
      as_of: today, scope: all ? "department" : "own_projects",
      projects_by_status: Object.fromEntries(projects.rows.map((r) => [String(r.status), Number(r.n)])),
      deliverables: dels.rows[0],
    });
  }));

  /* Each product area's own scoped reads live beside this file, one file per
     area, and are handed the same kit. */
  registerEquipmentMcpApi(app, k);
  registerRequestsMcpApi(app, k);
  registerSmcMcpApi(app, k);
  registerCreatorMcpApi(app, k);
}
