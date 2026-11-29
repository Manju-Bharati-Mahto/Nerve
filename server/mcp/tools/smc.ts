/* ═══════════════════════════════════════════════════════════════════════════
   TOOLS — SMC coverage

   The Social Media Council is the institute-level coverage network: students
   who cover their own institute's events. Two kinds of people use these tools
   and they never share one:

     an SMC MEMBER    sees and works their OWN assignments — accept, start,
                      submit the work — and nothing of anybody else's;
     an SMC MANAGER   assigns coverage, reviews what comes back, and hands an
                      assignment on or cancels it.

   The lifecycle is Nerve's: assigned → accepted → in progress → submitted →
   reviewed, or back to revision required and submitted again. There is no
   "decline": a member who cannot cover says so to their manager, who
   reassigns or cancels.

   Nerve's management routes take an assignment in ANY state — the page lets a
   manager review, reassign or cancel whatever is on screen. A tool is held
   tighter than that: it acts only from the state in which the action means
   what its name says, and re-reads the assignment at the moment of acting.

   NOT HERE, on purpose: creating, editing or deactivating members (accounts
   and contact details), setting an event's level, and escalating an assignment
   to Central Media — which changes the event's level as it goes.
   ═══════════════════════════════════════════════════════════════════════════ */
import { z } from "zod/v4";
import {
  ToolRefusal, decideTool, readTool, writeTool, zDate, zId, zLimit, zPriority, zTime, zUserId,
  type AnyTool, type ToolCtx,
} from "../tooling.js";

// ── Shapes the scoped reads return ──────────────────────────────────────────
interface Ref { id: string; name: string | null }
interface Unit { id: number; name: string }
interface SmcAssignment {
  id: number; title: string; status: string;
  event: { id: number; name: string | null } | null;
  institute: Unit | null; member: Ref | null;
  date: string | null; start_time: string | null; end_time: string | null; venue: string | null;
  submission: { attempt: number; review_status: string } | null;
}
interface AssignmentDetail {
  assignment: SmcAssignment; is_mine: boolean; you_manage: boolean;
  you_can: { accept: boolean; start: boolean; submit: boolean };
}
interface SmcMember { id: string; name: string; designation: string | null; institute: Unit | null; active: boolean }
interface SmcEvent { id: number; code: string; name: string; level: string; institute: Unit | null; start_date: string | null }

const getAssignment = (ctx: ToolCtx, id: number) =>
  ctx.call<AssignmentDetail>("GET /v1/media/mcp/smc/assignments/:id", { params: { id } });

const words = (s: unknown) => String(s).replace(/_/g, " ");
const label = (a: SmcAssignment) =>
  `“${a.title}”${a.event?.name && a.event.name !== a.title ? ` (${a.event.name})` : ""}${a.date ? ` on ${a.date}` : ""}`;
const NOT_FOUND = "That assignment could not be found.";
const MANAGERS_ONLY = "SMC Management access only.";

/** The member a manager named — by Nerve's own sentences when it cannot be them. */
async function activeMember(ctx: ToolCtx, id: string): Promise<SmcMember> {
  const m = (await ctx.call<{ members: SmcMember[] }>("GET /v1/media/mcp/smc/members",
    { query: { id, include_inactive: true, limit: 1 } })).members[0];
  if (!m) throw new ToolRefusal("That SMC member could not be found. Use list_smc_members to find one.");
  if (!m.active) throw new ToolRefusal("That SMC member is inactive and cannot receive assignments.");
  return m;
}

/** What else that member is already covering that day. Reported, never blocking — the decision is the manager's. */
async function sameDay(ctx: ToolCtx, memberId: string, date: string | null, except?: number): Promise<SmcAssignment[]> {
  if (!date) return [];
  const r = await ctx.call<{ assignments: SmcAssignment[] }>("GET /v1/media/mcp/smc/assignments",
    { query: { member_id: memberId, from: date, to: date, limit: 50 } });
  return r.assignments.filter((x) => x.id !== except && x.status !== "reviewed");
}

/**
 * The caller's own assignment, read again at the moment of acting. Gone, or no
 * longer theirs, answers "not found" from the read itself. A status that moved
 * since the proposal is refused — unless it is already where this action
 * leads, which is a repeat of the same confirmation: that one is Nerve's to
 * answer, and it answers from its record without doing anything twice.
 */
async function mineAsProposed(ctx: ToolCtx, id: number, state: Record<string, unknown>, leadsTo: string) {
  const { assignment: x, is_mine } = await getAssignment(ctx, id);
  if (!is_mine) throw new ToolRefusal(NOT_FOUND);
  if (x.status !== state.status && x.status !== leadsTo)
    throw new ToolRefusal(`This assignment is now ${words(x.status)}, not ${words(state.status)} as it was when you `
      + "confirmed. Nothing was changed — look at it again.");
}

const zLink = (what: string) => z.string().trim().max(600)
  .regex(/^https?:\/\/\S+$/i, "Use a full link starting with https:// (or http://), with no spaces.").describe(what);
const SMC_STATUS = z.enum(["assigned", "accepted", "in_progress", "submitted", "reviewed", "revision_required",
                           "cancelled", "missed"]);
/* Nerve is run on India time, which has no daylight saving: a deadline given
   as a day and a time there is this fixed offset from UTC. */
const NERVE_UTC_OFFSET = "+05:30";

export const smcTools: AnyTool[] = [
  // ── The member's side ─────────────────────────────────────────────────────
  readTool({
    name: "get_smc_my_day",
    title: "My SMC coverage",
    description:
      "The caller's own SMC coverage assignments, most urgent first: anything sent back for revision, then today's, "
      + "then overdue, then upcoming. Each has its event, date, time, venue, brief, submission deadline, the latest "
      + "submission with any feedback, and what the caller can do next (accept, start, submit). Open work only "
      + "unless include_closed is set. For SMC members; it never shows anyone else's assignments.",
    input: z.object({
      include_closed: z.boolean().optional().describe("Also return assignments that were reviewed or cancelled."),
      limit: zLimit,
    }).strict(),
    requires: ["smc.member"], uses: ["GET /v1/media/mcp/smc/my-day"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/smc/my-day", { query: { include_closed: a.include_closed, limit: a.limit } }),
  }),

  readTool({
    name: "get_smc_assignment",
    title: "Open an SMC assignment",
    description:
      "One SMC coverage assignment in full: event, institute, member, date and venue, the brief, where it stands, "
      + "and its latest submission — links, counts, note, review outcome and feedback. An SMC member can open only "
      + "their own; an SMC manager can open any. Anything else is refused as \"not found\". Submission links are "
      + "stored as the member typed them — Nerve does not check that they open.",
    input: z.object({ assignment_id: zId("SMC assignment") }).strict(),
    requires: [], requiresAny: ["smc.member", "smc.manage"], uses: ["GET /v1/media/mcp/smc/assignments/:id"],
    run: (ctx, a) => getAssignment(ctx, a.assignment_id),
  }),

  writeTool({
    name: "accept_smc_assignment",
    title: "Accept my coverage assignment",
    description:
      "Accept a coverage assignment that was given to the caller. Only the caller's own assignment, and only while "
      + "it is still \"assigned\". Whoever assigned it is told. There is no decline in Nerve: a member who cannot "
      + "cover an event tells their SMC manager, who reassigns or cancels it.",
    input: z.object({ assignment_id: zId("SMC assignment") }).strict(),
    requires: ["smc.member"],
    uses: ["GET /v1/media/mcp/smc/assignments/:id", "POST /v1/media/smc/assignments/:id/accept"],
    async propose(ctx, a) {
      const { assignment: x, is_mine, you_can } = await getAssignment(ctx, a.assignment_id);
      if (!is_mine) throw new ToolRefusal(NOT_FOUND);
      if (x.status === "cancelled") throw new ToolRefusal("This assignment has been cancelled.");
      if (!you_can.accept) throw new ToolRefusal("This assignment cannot be accepted from its current state.");
      return { summary: `Accept the coverage assignment ${label(x)}.`,
               details: { assignment: label(x), institute: x.institute?.name ?? null, venue: x.venue,
                          start_time: x.start_time, end_time: x.end_time },
               warnings: ["Whoever assigned it is notified."], state: { status: x.status } };
    },
    async execute(ctx, a, idem, state) {
      await mineAsProposed(ctx, a.assignment_id, state, "accepted");
      const r = await ctx.call<{ smc_status: string }>("POST /v1/media/smc/assignments/:id/accept",
        { params: { id: a.assignment_id }, body: {}, idempotencyKey: idem() });
      return { assignment_id: a.assignment_id, status: r.smc_status };
    },
  }),

  writeTool({
    name: "start_smc_coverage",
    title: "Start my coverage",
    description:
      "Mark the caller's own accepted assignment as in progress — they have started covering the event. Only from "
      + "\"accepted\". Whoever assigned it is told. Starting is optional: work can be submitted straight from "
      + "\"accepted\".",
    input: z.object({ assignment_id: zId("SMC assignment") }).strict(),
    requires: ["smc.member"],
    uses: ["GET /v1/media/mcp/smc/assignments/:id", "POST /v1/media/smc/assignments/:id/start"],
    async propose(ctx, a) {
      const { assignment: x, is_mine, you_can } = await getAssignment(ctx, a.assignment_id);
      if (!is_mine) throw new ToolRefusal(NOT_FOUND);
      if (x.status === "cancelled") throw new ToolRefusal("This assignment has been cancelled.");
      if (!you_can.start) throw new ToolRefusal("This assignment cannot be started from its current state.");
      return { summary: `Start covering ${label(x)}: mark the assignment in progress.`,
               details: { assignment: label(x), venue: x.venue },
               warnings: ["Whoever assigned it is notified."], state: { status: x.status } };
    },
    async execute(ctx, a, idem, state) {
      await mineAsProposed(ctx, a.assignment_id, state, "in_progress");
      const r = await ctx.call<{ smc_status: string }>("POST /v1/media/smc/assignments/:id/start",
        { params: { id: a.assignment_id }, body: {}, idempotencyKey: idem() });
      return { assignment_id: a.assignment_id, status: r.smc_status };
    },
  }),

  writeTool({
    name: "submit_smc_work",
    title: "Submit my coverage for review",
    description:
      "Submit the caller's coverage for one of their own assignments: at least a Drive link or a Photos link, "
      + "optionally a media-library link, a reference link, how many photos and videos, and a note. It goes to "
      + "review and the manager who assigned it is told. Allowed once the assignment is accepted or in progress, "
      + "or when a revision was asked for — that is a new attempt and the earlier one is kept. The links must "
      + "already exist; this uploads nothing.",
    input: z.object({
      assignment_id: zId("SMC assignment"),
      drive_url: zLink("A link to the work on Google Drive.").optional(),
      photos_url: zLink("A link to the photos.").optional(),
      media_library_url: zLink("A link to the work in the media library.").optional(),
      reference_url: zLink("A reference link, such as the published post.").optional(),
      photo_count: z.number().int().min(0).max(100000).optional().describe("How many photos were captured."),
      video_count: z.number().int().min(0).max(100000).optional().describe("How many videos were captured."),
      note: z.string().trim().max(1000).optional().describe("A note for the reviewer."),
    }).strict(),
    requires: ["smc.member"],
    uses: ["GET /v1/media/mcp/smc/assignments/:id", "POST /v1/media/smc/assignments/:id/submit"],
    async propose(ctx, a) {
      if (!a.drive_url && !a.photos_url)
        throw new ToolRefusal("Add at least one link to your work — a Drive or Photos link.");
      const { assignment: x, is_mine, you_can } = await getAssignment(ctx, a.assignment_id);
      if (!is_mine) throw new ToolRefusal(NOT_FOUND);
      if (x.status === "cancelled") throw new ToolRefusal("This assignment has been cancelled.");
      if (x.status === "reviewed") throw new ToolRefusal("This coverage has already been reviewed and accepted.");
      if (!you_can.submit)
        throw new ToolRefusal(x.status === "submitted"
          ? "This work has already been submitted and is awaiting review."
          : "Accept and start this assignment before submitting your work.");
      const attempt = (x.submission?.attempt ?? 0) + 1;
      const links = { drive: a.drive_url ?? null, photos: a.photos_url ?? null,
                      media_library: a.media_library_url ?? null, reference: a.reference_url ?? null };
      return {
        summary: `${attempt > 1 ? `Resubmit your coverage (attempt ${attempt})` : "Submit your coverage"} for ${label(x)}, `
          + `with ${Object.values(links).filter(Boolean).length} link(s), for review.`,
        details: { assignment: label(x), attempt, links, photo_count: a.photo_count ?? 0, video_count: a.video_count ?? 0,
                   note: a.note ?? null },
        warnings: ["Whoever assigned it is notified. A submission cannot be edited or withdrawn; a correction is a "
                   + "new attempt, after the reviewer asks for one."],
        state: { status: x.status },
      };
    },
    async execute(ctx, a, idem, state) {
      await mineAsProposed(ctx, a.assignment_id, state, "submitted");
      const r = await ctx.call<{ smc_status: string; attempt: number }>("POST /v1/media/smc/assignments/:id/submit", {
        params: { id: a.assignment_id }, idempotencyKey: idem(), body: {
          drive_url: a.drive_url ?? "", photos_url: a.photos_url ?? "", media_library_url: a.media_library_url ?? "",
          reference_url: a.reference_url ?? "", note: a.note ?? "", photo_count: a.photo_count ?? 0,
          video_count: a.video_count ?? 0 } });
      return { assignment_id: a.assignment_id, status: r.smc_status, attempt: Number(r.attempt) };
    },
  }),

  // ── The manager's side: reading ───────────────────────────────────────────
  readTool({
    name: "get_smc_overview",
    title: "SMC at a glance",
    description:
      "The SMC network in numbers: members (and how many are active), institutes covered, assignments today, and "
      + "how many assignments stand at each stage — assigned, accepted, in_progress, submitted (waiting for review), "
      + "reviewed, revision_required — plus `missed` (past the submission deadline and still not submitted) and "
      + "`unaccepted` (dated today or earlier and still not accepted). Cancelled assignments are not counted. For "
      + "SMC managers.",
    input: z.object({}).strict(),
    requires: ["smc.manage"], uses: ["GET /v1/media/smc/overview"],
    run: (ctx) => ctx.call("GET /v1/media/smc/overview"),
  }),

  readTool({
    name: "search_smc_assignments",
    title: "Search SMC assignments",
    description:
      "Find SMC coverage assignments by event, title or member name, status, member, institute, event or date. "
      + "status \"submitted\" is the review queue; \"missed\" is past its deadline and still unsubmitted. Cancelled "
      + "assignments are left out unless asked for by status. Newest coverage date first, up to 50 — the result "
      + "says when there are more. For SMC managers. Use get_smc_assignment for one in full.",
    input: z.object({
      q: z.string().trim().max(120).optional().describe("Part of the assignment's title, its event's name or the member's name."),
      status: SMC_STATUS.optional(),
      member_id: zUserId("the SMC member").optional(),
      institute_id: zId("institute (academic unit)").optional(),
      event_id: zId("event (project)").optional(),
      from: zDate("Only coverage on or after this day").optional(),
      to: zDate("Only coverage on or before this day").optional(),
      limit: zLimit,
    }).strict(),
    requires: ["smc.manage"], uses: ["GET /v1/media/mcp/smc/assignments"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/smc/assignments", { query: {
      q: a.q, status: a.status, member_id: a.member_id, institute_id: a.institute_id, event_id: a.event_id,
      from: a.from, to: a.to, limit: a.limit } }),
  }),

  readTool({
    name: "get_smc_performance",
    title: "SMC performance",
    description:
      "Counts per SMC member — assignments given, accepted, submitted, reviewed, sent back for revision, missed "
      + "(deadline passed, nothing submitted) and late (submitted after the deadline) — and per institute: active "
      + "members, institute-level events, assignments covered and completed. Up to 50 of each; the result says "
      + "when there are more. These are counts Nerve derived from its records, not a judgement of anyone: say them "
      + "as counts. For SMC managers.",
    input: z.object({
      q: z.string().trim().max(80).optional().describe("Part of a member's or an institute's name."),
      sort_members_by: z.enum(["name", "total", "missed", "late", "reviewed"]).optional().describe("Default name."),
      include_inactive: z.boolean().optional().describe("Also list deactivated members."),
      limit: zLimit,
    }).strict(),
    requires: ["smc.manage"], uses: ["GET /v1/media/smc/performance"],
    async run(ctx, a) {
      const r = await ctx.call<{ members: Array<Record<string, unknown>>; institutes: Array<Record<string, unknown>> }>(
        "GET /v1/media/smc/performance");
      const needle = a.q?.toLowerCase();
      const has = (...v: unknown[]) => !needle || v.some((x) => String(x ?? "").toLowerCase().includes(needle));
      const limit = a.limit ?? 25, by = a.sort_members_by ?? "name";
      const members = (r.members ?? [])
        .filter((m) => (a.include_inactive || !!m.is_active) && has(m.full_name, m.institute))
        .map((m) => ({ id: String(m.id), name: String(m.full_name ?? ""), institute: m.institute ?? null, active: !!m.is_active,
          total: Number(m.total), accepted: Number(m.accepted), submitted: Number(m.submitted), reviewed: Number(m.reviewed),
          revision_required: Number(m.revision_required), missed: Number(m.missed), late: Number(m.late) }));
      if (by !== "name") members.sort((x, y) => y[by] - x[by] || x.name.localeCompare(y.name));
      const institutes = (r.institutes ?? []).filter((i) => has(i.name))
        .map((i) => ({ id: Number(i.id), name: i.name, active_members: Number(i.active_members),
          institute_level_events: Number(i.events), assignments: Number(i.covered), reviewed: Number(i.completed) }));
      return {
        members_total: members.length, members_truncated: members.length > limit, members: members.slice(0, limit),
        institutes_total: institutes.length, institutes_truncated: institutes.length > limit,
        institutes: institutes.slice(0, limit),
      };
    },
  }),

  readTool({
    name: "list_smc_members",
    title: "SMC members",
    description:
      "The SMC members: each one's id, name, designation, the institute they cover and whether they are active. "
      + "Never contact details. Search by name, designation or institute. Active members only unless "
      + "include_inactive is set. Use it to get the member id an assignment needs. For SMC managers.",
    input: z.object({
      q: z.string().trim().max(80).optional().describe("Part of a name, designation or institute."),
      institute_id: zId("institute (academic unit)").optional(),
      include_inactive: z.boolean().optional().describe("Also list deactivated members, who cannot take assignments."),
      limit: zLimit,
    }).strict(),
    requires: ["smc.manage"], uses: ["GET /v1/media/mcp/smc/members"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/smc/members", { query: {
      q: a.q, institute_id: a.institute_id, include_inactive: a.include_inactive, limit: a.limit } }),
  }),

  readTool({
    name: "list_smc_assignable_events",
    title: "Events SMC can cover",
    description:
      "The live events that can take SMC coverage — institute, major-institute and university level — with each "
      + "one's id, dates, venue, institute and how many SMC assignments it already has. Search by name or code, "
      + "institute or dates. Newest first, up to 50. Use it to get the event id create_smc_assignment needs. For "
      + "SMC managers.",
    input: z.object({
      q: z.string().trim().max(120).optional().describe("Part of the event's name or code."),
      institute_id: zId("institute (academic unit)").optional(),
      from: zDate("Only events running on or after this day").optional(),
      to: zDate("Only events running on or before this day").optional(),
      limit: zLimit,
    }).strict(),
    requires: ["smc.manage"], uses: ["GET /v1/media/mcp/smc/events"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/smc/events", { query: {
      q: a.q, institute_id: a.institute_id, from: a.from, to: a.to, limit: a.limit } }),
  }),

  // ── The manager's side: assigning and deciding ────────────────────────────
  writeTool({
    name: "create_smc_assignment",
    title: "Assign SMC coverage",
    description:
      "Give an active SMC member a coverage assignment for an existing event. The event comes from "
      + "list_smc_assignable_events and the member from list_smc_members — never guess either id. The date defaults "
      + "to the event's first day. The member is notified. If they already have other coverage that day the "
      + "proposal says so; Nerve reports the overlap and leaves the decision to the manager. It cannot create an "
      + "event or a member.",
    input: z.object({
      event_id: zId("event (a project), from list_smc_assignable_events"),
      member_id: zUserId("the SMC member, from list_smc_members"),
      title: z.string().trim().min(1).max(160).optional().describe("Leave out to name it after the event."),
      date: zDate("The day to cover").optional().describe("The day to cover, as YYYY-MM-DD. Default: the event's first day."),
      start_time: zTime("When coverage starts").optional(), end_time: zTime("When coverage ends").optional(),
      venue: z.string().trim().max(200).optional(),
      coverage_requirements: z.string().trim().max(1000).optional().describe("What to cover."),
      deliverables_required: z.string().trim().max(1000).optional().describe("What to hand in."),
      instructions: z.string().trim().max(1000).optional().describe("Anything else the member should know."),
      priority: zPriority.optional(),
      submission_deadline_date: zDate("The day the work is due").optional(),
      submission_deadline_time: zTime("The time it is due that day, India time").optional()
        .describe("The time it is due that day, as HH:MM (24-hour), India time. Default 23:59."),
    }).strict(),
    requires: ["smc.manage"],
    uses: ["GET /v1/media/mcp/smc/events", "GET /v1/media/mcp/smc/members", "GET /v1/media/mcp/smc/assignments",
           "POST /v1/media/smc/assignments"],
    async propose(ctx, a) {
      if (a.start_time && a.end_time && a.end_time <= a.start_time)
        throw new ToolRefusal("The end time must be after the start time.");
      if (a.submission_deadline_time && !a.submission_deadline_date)
        throw new ToolRefusal("Give submission_deadline_date with submission_deadline_time.");
      /* Nerve's route takes any project id. A tool takes only what the
         assignment form offers: a live event at a level SMC covers. */
      const ev = (await ctx.call<{ events: SmcEvent[] }>("GET /v1/media/mcp/smc/events",
        { query: { id: a.event_id, limit: 1 } })).events[0];
      if (!ev) throw new ToolRefusal("That event could not be found among the events SMC can cover. "
        + "Use list_smc_assignable_events to find one.");
      const m = await activeMember(ctx, a.member_id);
      const date = a.date ?? ev.start_date;
      if (!date) throw new ToolRefusal("This event has no start date — say which day to cover.");
      if (a.submission_deadline_date && a.submission_deadline_date < date)
        throw new ToolRefusal("The submission deadline must be on or after the day of coverage.");
      const clashes = await sameDay(ctx, m.id, date);
      const again = clashes.filter((c) => c.event?.id === ev.id);
      const deadline = a.submission_deadline_date
        ? `${a.submission_deadline_date} ${a.submission_deadline_time ?? "23:59"} (India time)` : null;
      return {
        summary: `Assign ${m.name}${m.institute ? ` (${m.institute.name})` : ""} to cover “${ev.name}” on ${date}`
          + (a.start_time ? `, ${a.start_time}${a.end_time ? `–${a.end_time}` : ""}` : "")
          + (a.venue ? `, at ${a.venue}` : "") + (deadline ? `, work due ${deadline}` : "") + ".",
        details: { event: `${ev.name} (${ev.code})`, event_level: ev.level, event_institute: ev.institute?.name ?? null,
                   member: m.name, member_institute: m.institute?.name ?? null, title: a.title ?? ev.name, date,
                   start_time: a.start_time ?? null, end_time: a.end_time ?? null, venue: a.venue ?? null,
                   priority: a.priority ?? "normal", submission_deadline: deadline,
                   coverage_requirements: a.coverage_requirements ?? null,
                   deliverables_required: a.deliverables_required ?? null, instructions: a.instructions ?? null },
        warnings: [
          ...(again.length ? [`${m.name} already has an assignment for this same event that day; this creates another.`] : []),
          ...(clashes.length > again.length
            ? [`${m.name} already has other coverage that day: ${clashes.filter((c) => c.event?.id !== ev.id).slice(0, 5)
              .map((c) => `“${c.title}”${c.start_time ? ` at ${c.start_time}` : ""}`).join(", ")}.`] : []),
          ...(m.institute && ev.institute && m.institute.id !== ev.institute.id
            ? [`${m.name} covers ${m.institute.name}; this event belongs to ${ev.institute.name}.`] : []),
          `${m.name} is notified in Nerve.`,
        ],
        /* The date is fixed here and sent explicitly: left out, the route
           would derive it from the event again at the moment of writing. */
        state: { date },
      };
    },
    async execute(ctx, a, idem, state) {
      // Still a live event SMC can cover; the route itself re-checks the member.
      const ev = (await ctx.call<{ events: SmcEvent[] }>("GET /v1/media/mcp/smc/events",
        { query: { id: a.event_id, limit: 1 } })).events[0];
      if (!ev) throw new ToolRefusal("That event can no longer take SMC coverage. Nothing was created.");
      const r = await ctx.call<{ id: number; conflicts?: unknown[] }>("POST /v1/media/smc/assignments", {
        idempotencyKey: idem(), body: {
          project_id: a.event_id, member_id: a.member_id, title: a.title, start_date: String(state.date),
          start_time: a.start_time, end_time: a.end_time, venue: a.venue ?? "", priority: a.priority ?? "normal",
          coverage_requirements: a.coverage_requirements ?? "", deliverables_required: a.deliverables_required ?? "",
          instructions: a.instructions ?? "",
          submission_deadline: a.submission_deadline_date
            ? `${a.submission_deadline_date}T${a.submission_deadline_time ?? "23:59"}:00${NERVE_UTC_OFFSET}` : null,
        } });
      return { assignment_id: Number(r.id), status: "assigned", date: state.date,
               other_coverage_that_day: (r.conflicts ?? []).length };
    },
  }),

  decideTool({
    name: "review_smc_submission",
    title: "Review an SMC submission",
    description:
      "Record the SMC manager's verdict on the work submitted for an assignment: \"reviewed\" accepts it, "
      + "\"revision_required\" sends it back with feedback saying what to change, which is required. Only for an "
      + "assignment whose latest submission is waiting for review. The member is told. Look at the work first "
      + "(get_smc_assignment gives the links) — you are recording the person's judgement, not making one.",
    input: z.object({
      assignment_id: zId("SMC assignment"),
      decision: z.enum(["reviewed", "revision_required"]).describe("reviewed = the work is accepted; revision_required = it goes back to the member."),
      feedback: z.string().trim().max(1500).optional().describe("Required when asking for a revision: what needs to change."),
    }).strict(),
    requires: ["smc.manage"],
    uses: ["GET /v1/media/mcp/smc/assignments/:id", "POST /v1/media/smc/assignments/:id/review"],
    async propose(ctx, a) {
      if (a.decision === "revision_required" && !a.feedback)
        throw new ToolRefusal("Please say what needs to change so the member can act on it.");
      const { assignment: x, you_manage } = await getAssignment(ctx, a.assignment_id);
      if (!you_manage) throw new ToolRefusal(MANAGERS_ONLY);
      if (!x.submission) throw new ToolRefusal("There is no submission to review yet.");
      if (x.status !== "submitted")
        throw new ToolRefusal(
          x.status === "cancelled" ? "This assignment has been cancelled."
            : x.status === "reviewed" ? "This submission has already been reviewed and accepted."
              : x.status === "revision_required" ? "A revision has already been asked for; the member has not resubmitted yet."
                : "There is no submission waiting for review on this assignment.");
      const who = x.member?.name ?? "the member";
      return {
        summary: a.decision === "reviewed"
          ? `Accept ${who}'s submission (attempt ${x.submission.attempt}) for ${label(x)}.`
          : `Send ${who}'s submission (attempt ${x.submission.attempt}) for ${label(x)} back for revision: “${a.feedback}”`,
        details: { assignment: label(x), member: x.member?.name ?? null, institute: x.institute?.name ?? null,
                   attempt: x.submission.attempt, decision: a.decision, feedback: a.feedback ?? null },
        warnings: [a.decision === "reviewed"
          ? `The review is recorded in the person's name and closes the assignment. ${who} is told.`
          : `It goes back to ${who}, who is told with the feedback and can submit again.`],
        state: { status: x.status, attempt: x.submission.attempt },
      };
    },
    async execute(ctx, a, idem, state) {
      /* Nerve's route writes the verdict onto the newest attempt in whatever
         state it finds it. That it is still the attempt the person looked at,
         and still waiting, is therefore checked here. */
      const { assignment: x } = await getAssignment(ctx, a.assignment_id);
      const attempt = x.submission?.attempt ?? 0;
      if (attempt === state.attempt && x.status === a.decision && x.submission?.review_status === a.decision)
        return { assignment_id: a.assignment_id, status: x.status, attempt, note: "That decision was already recorded." };
      if (attempt !== state.attempt || x.status !== state.status)
        throw new ToolRefusal("This submission changed since you confirmed — it was reviewed, resubmitted or the "
          + "assignment moved on. Nothing was recorded — look at it again.");
      const r = await ctx.call<{ smc_status: string }>("POST /v1/media/smc/assignments/:id/review",
        { params: { id: a.assignment_id }, idempotencyKey: idem(), body: { decision: a.decision, feedback: a.feedback ?? "" } });
      return { assignment_id: a.assignment_id, status: r.smc_status, attempt };
    },
  }),

  decideTool({
    name: "reassign_smc_assignment",
    title: "Hand an SMC assignment to another member",
    description:
      "Move an SMC coverage assignment to another active member. The new member starts it from the beginning — "
      + "the earlier acceptance is cleared — and both people are told; the handover is kept on record with the "
      + "reason. Only for an assignment still being worked (assigned, accepted, in progress or revision required): "
      + "submitted work is reviewed first, and reviewed or cancelled assignments do not change hands here.",
    input: z.object({
      assignment_id: zId("SMC assignment"),
      member_id: zUserId("the SMC member to hand it to, from list_smc_members"),
      reason: z.string().trim().max(500).optional().describe("Why it is changing hands. Kept on the record."),
    }).strict(),
    requires: ["smc.manage"],
    uses: ["GET /v1/media/mcp/smc/assignments/:id", "GET /v1/media/mcp/smc/members", "GET /v1/media/mcp/smc/assignments",
           "POST /v1/media/smc/assignments/:id/reassign"],
    async propose(ctx, a) {
      const { assignment: x, you_manage } = await getAssignment(ctx, a.assignment_id);
      if (!you_manage) throw new ToolRefusal(MANAGERS_ONLY);
      if (x.status === "cancelled") throw new ToolRefusal("This assignment has been cancelled.");
      if (x.status === "reviewed") throw new ToolRefusal("This coverage has already been reviewed; it cannot change hands.");
      if (x.status === "submitted")
        throw new ToolRefusal("Work has been submitted on this assignment and is waiting for review. Review it first — "
          + "reassigning would start the assignment again from the beginning.");
      if (x.member?.id === a.member_id) throw new ToolRefusal("That assignment is already with this member.");
      const to = await activeMember(ctx, a.member_id);
      const clashes = await sameDay(ctx, to.id, x.date, x.id);
      const from = x.member?.name ?? null;
      return {
        summary: `Reassign ${label(x)} ${from ? `from ${from} ` : ""}to ${to.name}${to.institute ? ` (${to.institute.name})` : ""}`
          + (a.reason ? `: “${a.reason}”` : "") + ".",
        details: { assignment: label(x), from, to: to.name, to_institute: to.institute?.name ?? null,
                   status_now: x.status, reason: a.reason ?? null },
        warnings: [
          ...(x.status !== "assigned" ? [`It is ${words(x.status)} now and goes back to “assigned”: ${to.name} starts from the beginning.`] : []),
          ...(clashes.length ? [`${to.name} already has other coverage that day: ${clashes.slice(0, 5).map((c) => `“${c.title}”`).join(", ")}.`] : []),
          from ? `${from} and ${to.name} are both told.` : `${to.name} is notified.`,
        ],
        state: { member: x.member?.id ?? null, status: x.status },
      };
    },
    async execute(ctx, a, idem, state) {
      const { assignment: x } = await getAssignment(ctx, a.assignment_id);
      const now = x.member?.id ?? null;
      // Already with them is a repeat of the same confirmation: Nerve answers that from its record, or refuses in its own words.
      if (now !== a.member_id && (now !== (state.member ?? null) || x.status !== state.status))
        throw new ToolRefusal("That assignment changed since you confirmed — it changed hands or moved on. "
          + "Nothing was changed — propose it again.");
      await ctx.call("POST /v1/media/smc/assignments/:id/reassign", { params: { id: a.assignment_id },
        idempotencyKey: idem(), body: { member_id: a.member_id, reason: a.reason ?? "" } });
      return { assignment_id: a.assignment_id, reassigned_to: a.member_id };
    },
  }),

  decideTool({
    name: "cancel_smc_assignment",
    title: "Cancel an SMC assignment",
    description:
      "Cancel an SMC coverage assignment. It is kept as history, never deleted, and the member is told, with the "
      + "reason if one is given. A cancelled assignment cannot be reopened through a connected application. Not for "
      + "coverage that has already been reviewed — that is finished work.",
    input: z.object({
      assignment_id: zId("SMC assignment"),
      reason: z.string().trim().max(500).optional().describe("Why it is being cancelled. The member sees it."),
    }).strict(),
    requires: ["smc.manage"], destructive: true,
    uses: ["GET /v1/media/mcp/smc/assignments/:id", "POST /v1/media/smc/assignments/:id/cancel"],
    async propose(ctx, a) {
      const { assignment: x, you_manage } = await getAssignment(ctx, a.assignment_id);
      if (!you_manage) throw new ToolRefusal(MANAGERS_ONLY);
      if (x.status === "cancelled") throw new ToolRefusal("This assignment has already been cancelled.");
      if (x.status === "reviewed")
        throw new ToolRefusal("This coverage has already been reviewed and accepted. Cancelling finished work is not "
          + "done through a connected application.");
      const who = x.member?.name ?? null;
      return {
        summary: `Cancel the coverage assignment ${label(x)}${who ? `, assigned to ${who}` : ""}`
          + (a.reason ? `: “${a.reason}”` : "") + ".",
        details: { assignment: label(x), member: who, institute: x.institute?.name ?? null, status_now: x.status,
                   reason: a.reason ?? null },
        warnings: [
          ...(x.status === "submitted" ? ["Work has been submitted on it and is waiting for review; cancelling leaves that unreviewed."] : []),
          ...(x.status === "in_progress" ? [`${who ?? "The member"} has already started covering it.`] : []),
          `It stays on record as cancelled and cannot be reopened here.${who ? ` ${who} is told.` : ""}`,
        ],
        state: { member: x.member?.id ?? null, status: x.status },
      };
    },
    async execute(ctx, a, idem, state) {
      /* Nerve's route cancels again whatever it is given, overwriting the
         reason and telling the member twice. Already cancelled is therefore
         answered here, and nothing is sent. */
      const { assignment: x } = await getAssignment(ctx, a.assignment_id);
      if (x.status === "cancelled")
        return { assignment_id: a.assignment_id, status: "cancelled", note: "It was already cancelled." };
      if (x.status !== state.status || (x.member?.id ?? null) !== (state.member ?? null))
        throw new ToolRefusal(`This assignment changed since you confirmed — it is now ${words(x.status)}`
          + `${x.member?.name ? `, with ${x.member.name}` : ""}. Nothing was changed — look at it again.`);
      await ctx.call("POST /v1/media/smc/assignments/:id/cancel", { params: { id: a.assignment_id },
        idempotencyKey: idem(), body: { reason: a.reason ?? "" } });
      return { assignment_id: a.assignment_id, status: "cancelled" };
    },
  }),
];
