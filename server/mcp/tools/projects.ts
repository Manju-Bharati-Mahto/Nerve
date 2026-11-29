/* ═══════════════════════════════════════════════════════════════════════════
   TOOLS — projects, their crew, and assigning work on them

   Who may do what here is Nerve's to decide and is decided by the endpoint
   each tool calls (see the Media Ops crew workflow rules): the Coordinator
   routes a project to ONE team and never names individuals; a Team Lead or
   Admin assigns on any project, an employee only on a project they are part
   of; only an Admin archives. A tool's own checks exist to give a clear "no"
   one step earlier — never to say "yes".
   ═══════════════════════════════════════════════════════════════════════════ */
import { z } from "zod/v4";
import {
  ToolRefusal, decideTool, readTool, writeTool, zDate, zId, zLimit, zPriority, zText, zTime, zUserId,
  type AnyTool, type ToolCtx,
} from "../tooling.js";

// ── Shapes the scoped reads return ──────────────────────────────────────────
export interface Ref { id: string; name: string | null }
export interface ProjectDetail {
  project: {
    id: number; code: string; name: string; status: string; priority: string; type: string;
    team: { id: number; name: string } | null; owner: Ref | null;
    start_date: string | null; end_date: string | null; start_time: string | null; end_time: string | null;
  };
  crew: Array<{ id: string; name: string; is_project_manager: boolean }>;
  deliverables: Array<{ id: number; title: string; type: string; owner: Ref | null; status: string; due_date: string | null }>;
  closure_blockers: Array<{ id: number; title: string; reason: string }>;
  you_can: { manage: boolean; assign: boolean; approve_as_reviewer: boolean };
}
interface Lookups {
  project_types: Array<{ id: number; name: string }>;
  deliverable_types: Array<{ id: number; name: string }>;
  work_types: Array<{ id: number; name: string; kind: string }>;
  teams: Array<{ id: number; name: string; lead: string | null }>;
  academic_units: Array<{ id: number; name: string }>;
}

export const getProject = (ctx: ToolCtx, id: number) =>
  ctx.call<ProjectDetail>("GET /v1/media/mcp/projects/:id", { params: { id } });
const getLookups = (ctx: ToolCtx) => ctx.call<Lookups>("GET /v1/media/mcp/lookups");
const label = (p: ProjectDetail["project"]) => `${p.name} (${p.code})`;

/** Names for the people a tool was asked to assign — and a refusal for anyone it may not. */
export async function assignableNames(ctx: ToolCtx, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const r = await ctx.call<{ members: Array<{ id: string; full_name: string }> }>("GET /v1/media/members/assignable");
  const byId = new Map((r.members ?? []).map((m) => [String(m.id), String(m.full_name)]));
  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length)
    throw new ToolRefusal(
      `${unknown.length === 1 ? "This id is" : "These ids are"} not someone you can assign work to: ${unknown.join(", ")}. `
      + "Use get_assignable_members to see who you can.");
  for (const id of ids) out.set(id, byId.get(id) as string);
  return out;
}

const PROJECT_STATUS = z.enum(["proposed", "approved", "planning", "in_production", "in_review", "delivered",
                               "completed", "archived", "on_hold", "cancelled"]);
const IS_MANAGER_MSG = "Only the project's Team Lead, its owner or PM, or an Admin may do that on this project.";

export const projectTools: AnyTool[] = [
  readTool({
    name: "search_projects",
    title: "Search projects",
    description:
      "Find projects by name or code, status, type, team, owner or dates. By default it returns live projects "
      + "(not archived or cancelled); pass a status or include_closed to see the rest. An Admin, Team Lead or "
      + "Coordinator searches the department; everyone else searches the projects they are part of — the result's "
      + "`scope` says which, so never describe an employee's results as \"all projects\".",
    input: z.object({
      q: z.string().trim().max(120).optional().describe("Part of the project's name or code."),
      status: z.array(PROJECT_STATUS).max(10).optional().describe("Only these statuses."),
      include_closed: z.boolean().optional().describe("Also return archived and cancelled projects."),
      project_type_id: zId("project type").optional(),
      team_id: zId("team").optional(),
      owner_id: z.union([z.literal("me"), zUserId("the owner")]).optional().describe("Owner's id, or \"me\"."),
      from: zDate("Only projects running on or after this day").optional(),
      to: zDate("Only projects running on or before this day").optional(),
      limit: zLimit,
    }).strict(),
    requires: ["projects.read"], uses: ["GET /v1/media/mcp/projects"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/projects", { query: {
      q: a.q, status: a.status?.join(","), include_closed: a.include_closed, project_type_id: a.project_type_id,
      team_id: a.team_id, owner_id: a.owner_id, from: a.from, to: a.to, limit: a.limit } }),
  }),

  readTool({
    name: "get_project",
    title: "Open a project",
    description:
      "One project in full: its dates, team, owner, crew, deliverables (with status and due date), shoots, what "
      + "still holds it open, and what the caller may do on it. Refused as \"not found\" for a project the caller "
      + "cannot open in Nerve.",
    input: z.object({ project_id: zId("project") }).strict(),
    requires: ["projects.read"], uses: ["GET /v1/media/mcp/projects/:id"],
    run: (ctx, a) => getProject(ctx, a.project_id),
  }),

  readTool({
    name: "get_project_activity",
    title: "A project's history",
    description:
      "The recent history of one project and its deliverables: who did what and when (created, assigned, submitted, "
      + "reviewed, delivered, dispatched, status changes). Up to 60 events, newest first.",
    input: z.object({ project_id: zId("project"), limit: z.number().int().min(1).max(60).optional() }).strict(),
    requires: ["projects.read"], uses: ["GET /v1/media/projects/:id/activity"],
    async run(ctx, a) {
      const r = await ctx.call<{ activity: Array<Record<string, unknown>> }>(
        "GET /v1/media/projects/:id/activity", { params: { id: a.project_id } });
      const pick = (o: unknown, k: string) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined);
      return {
        events: (r.activity ?? []).slice(0, a.limit ?? 40).map((e) => ({
          at: e.occurred_at, who: e.actor ?? "Nerve", action: e.action, on: e.entity_type,
          deliverable: e.deliverable_title ?? null, version: e.version_no ?? null,
          // Only the plain state change; free-text notes in the trail are left out.
          from: pick(e.before, "status") ?? pick(e.before, "review_status") ?? null,
          to: pick(e.after, "status") ?? pick(e.after, "review_status") ?? pick(e.after, "approval_status") ?? null,
        })),
      };
    },
  }),

  writeTool({
    name: "create_project",
    title: "Create a project",
    description:
      "Create a Media Ops project, optionally with its first deliverables. Rules Nerve enforces: a Coordinator must "
      + "route it to a team (team_id) and cannot name individuals; a Team Lead creates it for their own team and may "
      + "name crew and deliverable owners; an employee's project is their own. A project with the same name and type "
      + "is refused unless allow_duplicate is true. Get ids from get_lookups and get_assignable_members first.",
    input: z.object({
      name: z.string().trim().min(3).max(120).describe("The project's name, 3–120 characters."),
      project_type_id: zId("project type"),
      start_date: zDate("First day").optional(),
      end_date: zDate("Last day").optional(),
      start_time: zTime("Start time on the first day").optional(),
      end_time: zTime("End time on the last day").optional(),
      priority: zPriority.optional(),
      description: z.string().trim().max(2000).optional(),
      team_id: zId("team the project is for").optional(),
      academic_unit_id: zId("academic unit").optional(),
      crew_user_ids: z.array(zUserId("a crew member")).max(15).optional().describe("People to put on the crew (Team Lead or Admin only)."),
      deliverables: z.array(z.object({
        deliverable_type_id: zId("deliverable type"),
        title: z.string().trim().max(160).optional().describe("Leave out to name it after its type."),
        owner_user_id: zUserId("the person who will own it").optional(),
        due_date: zDate("Due date").optional(),
        event_day: z.number().int().min(1).max(31).optional().describe("Which day of a multi-day event it is for."),
        priority: zPriority.optional(),
      }).strict()).max(20).optional(),
      allow_duplicate: z.boolean().optional().describe("Create it even though a project with this name and type exists."),
    }).strict(),
    requires: ["projects.create"],
    uses: ["GET /v1/media/mcp/lookups", "GET /v1/media/mcp/projects", "GET /v1/media/members/assignable", "POST /v1/media/projects"],
    async propose(ctx, a) {
      if (a.start_date && a.end_date && a.end_date < a.start_date)
        throw new ToolRefusal("The end date must be on or after the start date.");
      const lk = await getLookups(ctx);
      const type = lk.project_types.find((t) => t.id === a.project_type_id);
      if (!type) throw new ToolRefusal("That project type id is not in Nerve. Use get_lookups to find one.");
      const team = a.team_id ? lk.teams.find((t) => t.id === a.team_id) : null;
      if (a.team_id && !team) throw new ToolRefusal("That team id is not in Nerve. Use get_lookups to find one.");
      const dels = (a.deliverables ?? []).map((d) => {
        const dt = lk.deliverable_types.find((t) => t.id === d.deliverable_type_id);
        if (!dt) throw new ToolRefusal(`Deliverable type ${d.deliverable_type_id} is not in Nerve. Use get_lookups.`);
        return { ...d, type: dt.name };
      });
      const people = [...new Set([...(a.crew_user_ids ?? []), ...dels.flatMap((d) => (d.owner_user_id ? [d.owner_user_id] : []))])];
      const names = await assignableNames(ctx, people);
      const dup = (await ctx.call<{ projects: Array<{ code: string; name: string; type: string }> }>(
        "GET /v1/media/mcp/projects", { query: { q: a.name, include_closed: true, limit: 50 } })).projects
        .find((p) => p.name.trim().toLowerCase() === a.name.toLowerCase() && p.type === type.name);
      if (dup && !a.allow_duplicate)
        throw new ToolRefusal(`A ${type.name} project called “${dup.name}” already exists (${dup.code}). `
          + "Open that one, choose another name, or call again with allow_duplicate: true to create a second one.");
      return {
        summary: `Create the ${type.name} project “${a.name}”`
          + (team ? `, routed to ${team.name}${team.lead ? ` (lead: ${team.lead})` : ""}` : "")
          + (a.start_date ? `, ${a.start_date}${a.end_date && a.end_date !== a.start_date ? ` to ${a.end_date}` : ""}` : "")
          + (dels.length ? `, with ${dels.length} deliverable${dels.length === 1 ? "" : "s"}` : "") + ".",
        details: {
          name: a.name, type: type.name, team: team?.name ?? null, team_lead: team?.lead ?? null,
          dates: { start: a.start_date ?? null, end: a.end_date ?? null, start_time: a.start_time ?? null, end_time: a.end_time ?? null },
          priority: a.priority ?? "normal",
          crew: (a.crew_user_ids ?? []).map((id) => names.get(id)),
          deliverables: dels.map((d) => ({ title: d.title || d.type, type: d.type,
            owner: d.owner_user_id ? names.get(d.owner_user_id) : "unassigned", due_date: d.due_date ?? null })),
        },
        warnings: [
          ...(dup ? [`A project with this name and type already exists (${dup.code}); this creates another.`] : []),
          ...(people.length ? ["Everyone named is notified in Nerve."] : []),
        ],
      };
    },
    async execute(ctx, a, idem) {
      const r = await ctx.call<{ project: Record<string, unknown>; deliverables_created: number }>("POST /v1/media/projects", {
        idempotencyKey: idem(),
        body: {
          name: a.name, project_type_id: a.project_type_id, start_date: a.start_date, end_date: a.end_date,
          start_time: a.start_time, end_time: a.end_time, priority: a.priority, description: a.description ?? "",
          team_id: a.team_id, academic_unit_id: a.academic_unit_id, assignees: a.crew_user_ids,
          deliverables: a.deliverables?.map((d) => ({ deliverable_type_id: d.deliverable_type_id, title: d.title ?? "",
            owner_id: d.owner_user_id, due_date: d.due_date, event_day: d.event_day, priority: d.priority })),
          ...(a.allow_duplicate ? { force_duplicate: true } : {}),
        },
      });
      return { project: { id: Number(r.project.id), code: r.project.code, name: r.project.name, status: r.project.status },
               deliverables_created: r.deliverables_created };
    },
  }),

  writeTool({
    name: "update_project",
    title: "Edit a project",
    description:
      "Change a project's name, description, priority, dates or times, or (Coordinator or Admin only) which team it "
      + "is routed to. Moving the end date re-derives due dates that still follow the project's schedule. It does not "
      + "change status — use change_project_status.",
    input: z.object({
      project_id: zId("project"),
      name: z.string().trim().min(3).max(120).optional(),
      description: z.string().trim().max(2000).optional(),
      priority: zPriority.optional(),
      start_date: zDate("New first day").optional(),
      end_date: zDate("New last day").optional(),
      start_time: zTime("New start time").optional(),
      end_time: zTime("New end time").optional(),
      team_id: zId("team to route the project to").optional(),
    }).strict(),
    requires: ["projects.work"],
    uses: ["GET /v1/media/mcp/projects/:id", "GET /v1/media/mcp/lookups", "PATCH /v1/media/projects/:id"],
    async propose(ctx, a) {
      const { project_id, ...patch } = a;
      const keys = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined);
      if (!keys.length) throw new ToolRefusal("Say what to change: name, description, priority, dates, times or team.");
      const { project: p, you_can } = await getProject(ctx, project_id);
      if (!you_can.manage && ctx.me.user.media_role !== "coordinator")
        throw new ToolRefusal("Only the project's Team Lead, owner/PM, the Coordinator or an Admin may edit this project.");
      const start = a.start_date ?? p.start_date, end = a.end_date ?? p.end_date;
      if (start && end && end < start) throw new ToolRefusal("The end date must be on or after the start date.");
      let teamName: string | null = null;
      if (a.team_id) {
        const t = (await getLookups(ctx)).teams.find((x) => x.id === a.team_id);
        if (!t) throw new ToolRefusal("That team id is not in Nerve. Use get_lookups to find one.");
        teamName = `${t.name}${t.lead ? ` (lead: ${t.lead})` : ""}`;
      }
      const was: Record<string, unknown> = { name: p.name, priority: p.priority, start_date: p.start_date, end_date: p.end_date,
        start_time: p.start_time, end_time: p.end_time, team_id: p.team?.name ?? "no team" };
      const changes = keys.map((k) => ({ field: k.replace(/_id$/, "").replace(/_/g, " "),
        from: k === "description" ? "(current description)" : was[k] ?? null,
        to: k === "team_id" ? teamName : (patch as Record<string, unknown>)[k] }));
      return {
        summary: `Edit ${label(p)}: ${changes.map((c) => `${c.field} → ${String(c.to)}`).join("; ")}.`,
        details: { project: label(p), changes },
        warnings: [
          ...(a.team_id ? ["Routing to another team hands the project to that team's lead, who becomes its owner and PM."] : []),
          ...(a.end_date ? ["Deliverable due dates that still follow the project's schedule move with the end date."] : []),
        ],
      };
    },
    async execute(ctx, a, idem) {
      const { project_id, ...patch } = a;
      const r = await ctx.call<{ project: Record<string, unknown> }>("PATCH /v1/media/projects/:id",
        { params: { id: project_id }, body: patch, idempotencyKey: idem() });
      return { project: { id: Number(r.project.id), code: r.project.code, name: r.project.name, status: r.project.status } };
    },
  }),

  decideTool({
    name: "change_project_status",
    title: "Change a project's status",
    description:
      "Move a project to another status (for example planning → in_production, or completed). Nerve only allows "
      + "certain moves and says so if this is not one. A project cannot be completed while a deliverable is still "
      + "open unless an Admin gives an override_reason, which goes on the record. Archiving is Admin-only and must "
      + "also have been enabled for connected applications by a Media Ops Admin.",
    input: z.object({
      project_id: zId("project"),
      status: z.enum(["approved", "planning", "in_production", "in_review", "delivered", "completed", "on_hold", "cancelled", "archived"]),
      override_reason: zText(500, "Admin only: why the project is being completed with work still open.").optional(),
    }).strict(),
    requires: ["projects.work"], destructive: true,
    uses: ["GET /v1/media/mcp/projects/:id", "POST /v1/media/projects/:id/status"],
    async propose(ctx, a) {
      const { project: p, closure_blockers: open, you_can } = await getProject(ctx, a.project_id);
      if (p.status === a.status) throw new ToolRefusal(`${label(p)} is already ${a.status.replace(/_/g, " ")}.`);
      const approving = p.status === "proposed" && a.status === "approved";
      if (!(approving ? you_can.approve_as_reviewer : you_can.manage)) throw new ToolRefusal(IS_MANAGER_MSG);
      const admin = ctx.me.user.media_role === "admin";
      if (a.status === "archived") {
        if (!admin) throw new ToolRefusal("Only an Admin may archive a project.");
        if (!ctx.me.policy.allowed_tools.includes("archive_project"))
          throw new ToolRefusal("Archiving through a connected application is switched off. A Media Ops Admin can "
            + "enable it under Connected apps, or archive the project in Nerve.");
      }
      const warnings: string[] = [];
      if (a.status === "completed" && p.status !== "archived" && open.length) {
        const list = open.slice(0, 5).map((o) => `“${o.title}” ${o.reason}`).join("; ");
        if (!admin) throw new ToolRefusal(`This project can't be completed yet: ${list}.`);
        if (!a.override_reason)
          throw new ToolRefusal(`This project can't be completed yet: ${list}. To close it anyway, give an override_reason.`);
        warnings.push(`Closing with ${open.length} deliverable(s) still open: ${list}. The reason is recorded.`);
      }
      if (a.status === "cancelled") warnings.push("A cancelled project cannot be moved to any other status afterwards.");
      return {
        summary: `Move ${label(p)} from ${p.status.replace(/_/g, " ")} to ${a.status.replace(/_/g, " ")}.`,
        details: { project: label(p), from: p.status, to: a.status, override_reason: a.override_reason ?? null },
        warnings, state: { status: p.status },
      };
    },
    async execute(ctx, a, idem, state) {
      const { project: p } = await getProject(ctx, a.project_id);
      if (p.status !== state.status && p.status !== a.status)
        throw new ToolRefusal(`${label(p)} is now ${p.status.replace(/_/g, " ")}, not ${String(state.status).replace(/_/g, " ")} `
          + "as it was when you confirmed. Nothing was changed — propose the move again.");
      return ctx.call("POST /v1/media/projects/:id/status", { params: { id: a.project_id }, idempotencyKey: idem(),
        body: { status: a.status, ...(a.override_reason ? { override_reason: a.override_reason } : {}) } });
    },
  }),

  writeTool({
    name: "add_project_crew",
    title: "Add someone to a project's crew",
    description:
      "Put a Media Crew member on a project's crew, optionally as its PM (a project has one PM; naming a second is "
      + "refused). They are notified. To give them a specific deliverable or task, use assign_work instead — that "
      + "adds them to the crew as well.",
    input: z.object({
      project_id: zId("project"), user_id: zUserId("the crew member"),
      as_project_manager: z.boolean().optional().describe("Make them the project's PM."),
    }).strict(),
    requires: ["work.assign"],
    uses: ["GET /v1/media/mcp/projects/:id", "GET /v1/media/members/assignable", "POST /v1/media/projects/:id/assignments"],
    async propose(ctx, a) {
      const { project: p, crew, you_can } = await getProject(ctx, a.project_id);
      if (!you_can.assign) throw new ToolRefusal("You can assign crew only on a project you are part of.");
      const name = (await assignableNames(ctx, [a.user_id])).get(a.user_id);
      const already = crew.find((c) => c.id === a.user_id);
      if (already && (!a.as_project_manager || already.is_project_manager))
        throw new ToolRefusal(`${name} is already on the crew of ${label(p)}.`);
      return { summary: `${a.as_project_manager ? "Make" : "Add"} ${name} ${a.as_project_manager ? "the PM of" : "to the crew of"} ${label(p)}.`,
               details: { project: label(p), person: name, as_project_manager: !!a.as_project_manager },
               warnings: [`${name} is notified in Nerve.`] };
    },
    execute: (ctx, a, idem) => ctx.call("POST /v1/media/projects/:id/assignments", { params: { id: a.project_id },
      idempotencyKey: idem(), body: { user_id: a.user_id, is_project_manager: !!a.as_project_manager } }),
  }),

  decideTool({
    name: "remove_project_crew",
    title: "Take someone off a project's crew",
    description:
      "Remove a person from a project's crew. Refused while they still own or work on a live deliverable there — hand "
      + "that work to someone else first (assign_deliverable or assign_work). The project's owner and PM cannot be "
      + "removed this way. Their delivered work and history are never touched. Off by default: a Media Ops Admin "
      + "enables it under Connected apps.",
    input: z.object({ project_id: zId("project"), user_id: zUserId("the crew member to remove") }).strict(),
    requires: ["projects.work"], switch: "remove_project_crew", destructive: true,
    uses: ["GET /v1/media/mcp/projects/:id", "GET /v1/media/projects/:id/assignments/:uid/impact",
           "DELETE /v1/media/projects/:id/assignments/:uid"],
    async propose(ctx, a) {
      const { project: p, crew, you_can } = await getProject(ctx, a.project_id);
      if (!you_can.manage) throw new ToolRefusal("Only the project's Team Lead, its owner/PM or an Admin may take people off it.");
      const who = crew.find((c) => c.id === a.user_id);
      if (!who) throw new ToolRefusal(`That person is not on the crew of ${label(p)}.`);
      const impact = await ctx.call<{ blocking: Array<{ title: string; status: string; role: string }>;
        info: { work_items: number; upcoming_shoots: number } }>(
        "GET /v1/media/projects/:id/assignments/:uid/impact", { params: { id: a.project_id, uid: a.user_id } });
      if (impact.blocking.length)
        throw new ToolRefusal(`${who.name} is still working on ${impact.blocking.map((b) => `“${b.title}”`).join(", ")} `
          + "on this project. Hand that work to someone else or close it first, then remove them.");
      return {
        summary: `Take ${who.name} off the crew of ${label(p)}.`,
        details: { project: label(p), person: who.name, open_tasks_released: impact.info.work_items,
                   upcoming_shoots_released: impact.info.upcoming_shoots },
        warnings: ["Their open tasks and upcoming shoots on this project are released. Delivered work and history stay."],
      };
    },
    execute: (ctx, a, idem) => ctx.call("DELETE /v1/media/projects/:id/assignments/:uid",
      { params: { id: a.project_id, uid: a.user_id }, idempotencyKey: idem(), body: {} }),
  }),

  writeTool({
    name: "add_deliverable",
    title: "Add a deliverable to a project",
    description:
      "Add a deliverable (an output such as a reel, photos or a film) to an existing project. It is created "
      + "UNASSIGNED — to create one and give it to someone in a single step, use assign_work with new_deliverable. "
      + "A finished, archived or cancelled project takes no new deliverables.",
    input: z.object({
      project_id: zId("project"), deliverable_type_id: zId("deliverable type"),
      title: z.string().trim().max(160).optional().describe("Leave out to name it after its type."),
      due_date: zDate("Due date").optional(),
      event_day: z.number().int().min(1).max(31).optional().describe("Which day of a multi-day event it is for."),
      priority: zPriority.optional(),
      estimated_hours: z.number().min(0).max(999).optional(),
      spec_notes: z.string().trim().max(2000).optional().describe("What is wanted."),
    }).strict(),
    requires: ["projects.work"],
    uses: ["GET /v1/media/mcp/projects/:id", "GET /v1/media/mcp/lookups", "POST /v1/media/projects/:id/deliverables"],
    async propose(ctx, a) {
      const { project: p, you_can } = await getProject(ctx, a.project_id);
      if (!you_can.manage && ctx.me.user.media_role !== "coordinator")
        throw new ToolRefusal("Only the project's Team Lead, its owner or PM, the Coordinator or an Admin may add deliverables.");
      if (["completed", "archived", "cancelled"].includes(p.status))
        throw new ToolRefusal(`This project is ${p.status} — reopen it before adding deliverables.`);
      const dt = (await getLookups(ctx)).deliverable_types.find((t) => t.id === a.deliverable_type_id);
      if (!dt) throw new ToolRefusal("That deliverable type id is not in Nerve. Use get_lookups to find one.");
      return { summary: `Add the deliverable “${a.title || dt.name}” (${dt.name}) to ${label(p)}${a.due_date ? `, due ${a.due_date}` : ""}. Nobody is assigned to it yet.`,
               details: { project: label(p), title: a.title || dt.name, type: dt.name, due_date: a.due_date ?? null,
                          priority: a.priority ?? "normal" },
               warnings: ["The project's lead and owner are told there is new work to allocate."] };
    },
    async execute(ctx, a, idem) {
      const { project_id, ...body } = a;
      const r = await ctx.call<{ deliverable: Record<string, unknown> }>("POST /v1/media/projects/:id/deliverables",
        { params: { id: project_id }, body, idempotencyKey: idem() });
      return { deliverable: { id: Number(r.deliverable.id), title: r.deliverable.title, status: r.deliverable.status } };
    },
  }),

  writeTool({
    name: "assign_work",
    title: "Assign work on a project",
    description:
      "Give work on a project to one or more Media Crew members — the way a lead hands out work in Nerve. It lands "
      + "in each person's day and they are notified. The work can be: an EXISTING deliverable of the project "
      + "(deliverable_id), a NEW deliverable created with it (new_deliverable), or work with no output such as a "
      + "meeting (work_type_id, from get_lookups work_types of kind standard_task). With a deliverable, one assignee "
      + "is its accountable owner (owner_user_id, default the first). Taking an owned deliverable from its current "
      + "owner is a reassignment: both people are told. For a shoot, use schedule_shoot.",
    input: z.object({
      project_id: zId("project"),
      title: zText(160, "What the work is, in a few words."),
      assignee_user_ids: z.array(zUserId("an assignee")).min(1).max(10),
      owner_user_id: zUserId("the accountable owner, who must be one of the assignees").optional(),
      deliverable_id: zId("existing deliverable on this project").optional(),
      new_deliverable: z.object({
        deliverable_type_id: zId("deliverable type"),
        title: z.string().trim().max(160).optional().describe("Leave out to name it after its type."),
        due_date: zDate("Due date, if different from the work's").optional(),
        event_day: z.number().int().min(1).max(31).optional(),
        estimated_hours: z.number().min(0).max(999).optional(),
      }).strict().optional(),
      work_type_id: zId("work type (only for work with no deliverable)").optional(),
      priority: zPriority.optional(),
      start_date: zDate("When the work starts").optional(),
      due_date: zDate("When the work is due").optional(),
      notes: z.string().trim().max(1000).optional(),
    }).strict(),
    requires: ["work.assign"],
    uses: ["GET /v1/media/mcp/projects/:id", "GET /v1/media/mcp/lookups", "GET /v1/media/members/assignable",
           "POST /v1/media/projects/:id/work"],
    async propose(ctx, a) {
      if (a.deliverable_id && a.new_deliverable)
        throw new ToolRefusal("Create a new deliverable or take on an existing one — not both.");
      const withDeliverable = !!(a.deliverable_id || a.new_deliverable);
      if (withDeliverable && a.work_type_id)
        throw new ToolRefusal("Leave out work_type_id when the work is for a deliverable: its type decides the kind of work.");
      if (a.start_date && a.due_date && a.due_date < a.start_date)
        throw new ToolRefusal("The due date must be on or after the start date.");
      const assignees = [...new Set(a.assignee_user_ids)];
      const owner = withDeliverable ? (a.owner_user_id ?? assignees[0]) : null;
      if (owner && !assignees.includes(owner)) throw new ToolRefusal("The deliverable's owner must be one of the people you assign.");
      const { project: p, deliverables, you_can } = await getProject(ctx, a.project_id);
      if (!you_can.assign) throw new ToolRefusal("You can assign work only on a project you are part of.");
      const names = await assignableNames(ctx, assignees);
      const lk = withDeliverable && !a.new_deliverable ? null : await getLookups(ctx);
      let target = "", currentOwner: Ref | null = null, kind = "";
      if (a.deliverable_id) {
        const d = deliverables.find((x) => x.id === a.deliverable_id);
        if (!d) throw new ToolRefusal("That deliverable is not on this project.");
        if (["delivered", "not_required", "cancelled"].includes(d.status))
          throw new ToolRefusal(`“${d.title}” is ${d.status.replace(/_/g, " ")} — it can no longer take new work.`);
        target = `the deliverable “${d.title}”`; currentOwner = d.owner;
      } else if (a.new_deliverable) {
        const dt = lk?.deliverable_types.find((t) => t.id === a.new_deliverable?.deliverable_type_id);
        if (!dt) throw new ToolRefusal("That deliverable type id is not in Nerve. Use get_lookups to find one.");
        target = `a new deliverable “${a.new_deliverable.title || dt.name}” (${dt.name})`;
      } else {
        if (!a.work_type_id) throw new ToolRefusal("Say what the work is for: deliverable_id, new_deliverable, or a work_type_id.");
        const wt = lk?.work_types.find((t) => t.id === a.work_type_id);
        if (!wt) throw new ToolRefusal("That work type id is not in Nerve. Use get_lookups to find one.");
        if (wt.kind === "shoot") throw new ToolRefusal("A shoot is scheduled with schedule_shoot.");
        kind = wt.name;
      }
      const taking = currentOwner && currentOwner.id !== owner ? currentOwner : null;
      const people = assignees.map((id) => names.get(id)).join(", ");
      return {
        summary: `Assign “${a.title}” on ${label(p)} to ${people}`
          + (target ? `, for ${target}${assignees.length > 1 ? ` (owner: ${names.get(owner as string)})` : ""}` : ` (${kind})`)
          + (a.due_date ? `, due ${a.due_date}` : "") + "."
          + (taking ? ` This takes the deliverable from ${taking.name ?? "its current owner"}.` : ""),
        details: { project: label(p), work: a.title, assignees: assignees.map((id) => names.get(id)),
                   owner: owner ? names.get(owner) : null, for: target || kind, start_date: a.start_date ?? null,
                   due_date: a.due_date ?? null, priority: a.priority ?? "normal",
                   reassigned_from: taking?.name ?? null },
        warnings: [taking ? `${taking.name ?? "The current owner"} and ${names.get(owner as string)} are both told about the reassignment.`
                          : "Everyone assigned is notified in Nerve."],
        state: { owner: currentOwner?.id ?? null },
      };
    },
    async execute(ctx, a, idem, state) {
      const assignees = [...new Set(a.assignee_user_ids)];
      const withDeliverable = !!(a.deliverable_id || a.new_deliverable);
      const owner = withDeliverable ? (a.owner_user_id ?? assignees[0]) : undefined;
      let confirmReassign = false;
      if (a.deliverable_id) {
        const d = (await getProject(ctx, a.project_id)).deliverables.find((x) => x.id === a.deliverable_id);
        const now = d?.owner?.id ?? null;
        if (now !== (state.owner ?? null))
          throw new ToolRefusal("That deliverable changed hands since you confirmed. Nothing was changed — propose the assignment again.");
        confirmReassign = !!now && now !== owner;
      }
      const r = await ctx.call<{ assignment: Record<string, unknown>; deliverable: Record<string, unknown> | null }>(
        "POST /v1/media/projects/:id/work", { params: { id: a.project_id }, idempotencyKey: idem(), body: {
          title: a.title, assignees, owner_id: owner, deliverable_id: a.deliverable_id, new_deliverable: a.new_deliverable,
          work_type_id: withDeliverable ? undefined : a.work_type_id, priority: a.priority, start_date: a.start_date,
          due_date: a.due_date, notes: a.notes ?? "", ...(confirmReassign ? { confirm_reassign: true } : {}) } });
      return { assignment_id: Number(r.assignment.id),
               deliverable: r.deliverable ? { id: Number(r.deliverable.id), title: r.deliverable.title, status: r.deliverable.status } : null };
    },
  }),

  writeTool({
    name: "schedule_shoot",
    title: "Schedule a shoot",
    description:
      "Put a shoot on a project's calendar with its crew. The crew join the project and are notified. Equipment is "
      + "booked separately with book_equipment.",
    input: z.object({
      project_id: zId("project"), title: zText(160, "What is being shot."),
      date: zDate("The day of the shoot"),
      call_time: zTime("Call time").optional(), end_time: zTime("Wrap time").optional(),
      location: z.string().trim().max(200).optional(),
      notes: z.string().trim().max(1000).optional(),
      crew_user_ids: z.array(zUserId("a crew member")).max(15).optional(),
    }).strict(),
    requires: ["work.assign"],
    uses: ["GET /v1/media/mcp/projects/:id", "GET /v1/media/mcp/lookups", "GET /v1/media/members/assignable",
           "POST /v1/media/projects/:id/work"],
    async propose(ctx, a) {
      if (a.call_time && a.end_time && a.end_time <= a.call_time) throw new ToolRefusal("The wrap time must be after the call time.");
      const { project: p, you_can } = await getProject(ctx, a.project_id);
      if (!you_can.assign) throw new ToolRefusal("You can assign work only on a project you are part of.");
      const wt = (await getLookups(ctx)).work_types.find((t) => t.kind === "shoot");
      if (!wt) throw new ToolRefusal("No shoot work type is set up in Nerve. An Admin adds one in Settings → Work types.");
      const crew = [...new Set(a.crew_user_ids ?? [])];
      const names = await assignableNames(ctx, crew);
      return {
        summary: `Schedule the shoot “${a.title}” on ${label(p)} for ${a.date}`
          + (a.call_time ? ` at ${a.call_time}` : "") + (a.location ? `, at ${a.location}` : "")
          + (crew.length ? `, with ${crew.map((id) => names.get(id)).join(", ")}` : ", with no crew yet") + ".",
        details: { project: label(p), shoot: a.title, date: a.date, call_time: a.call_time ?? null, end_time: a.end_time ?? null,
                   location: a.location ?? "TBC", crew: crew.map((id) => names.get(id)) },
        warnings: crew.length ? ["The crew are notified in Nerve."] : [],
        state: { work_type_id: wt.id },
      };
    },
    async execute(ctx, a, idem, state) {
      const r = await ctx.call<{ shoot: Record<string, unknown> }>("POST /v1/media/projects/:id/work", {
        params: { id: a.project_id }, idempotencyKey: idem(), body: {
          work_type_id: state.work_type_id, title: a.title, shoot_date: a.date, call_time: a.call_time, end_time: a.end_time,
          location: a.location, notes: a.notes ?? "", crew: [...new Set(a.crew_user_ids ?? [])] } });
      return { shoot: { id: Number(r.shoot.id), title: r.shoot.title, status: r.shoot.status } };
    },
  }),
];
