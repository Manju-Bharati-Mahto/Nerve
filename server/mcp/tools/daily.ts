/* ═══════════════════════════════════════════════════════════════════════════
   TOOLS — the daily report (task log) and leave

   A daily report is ONE person's account of their own day. Every write here
   acts on the caller's own report and nobody else's; a lead reads and decides
   somebody's submitted report through the review tools, never edits it here.
   ═══════════════════════════════════════════════════════════════════════════ */
import { z } from "zod/v4";
import {
  ToolRefusal, decideTool, readTool, writeTool, zDate, zId, zTime, zUserId,
  type AnyTool, type ToolCtx,
} from "../tooling.js";

interface MyReport {
  date: string;
  report: { id: number; status: string; logged_minutes: number; can_submit: boolean } | null;
  tasks: Array<{ id: number; description: { text: string } | null; start_time: string; end_time: string; minutes: number; status: string }>;
}
const myReport = (ctx: ToolCtx, date: string) => ctx.call<MyReport>("GET /v1/media/mcp/reports/mine", { query: { date } });

/** A date is this many days before (positive) or after (negative) Nerve's today. */
const daysAgo = (today: string, date: string) => Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);

/* The task log is for the day just worked. Nerve's own default lets a report
   be filled in until the end of the next day; a connected application is held
   to that, so it cannot be used to write history. */
function assertLoggable(today: string, date: string) {
  const d = daysAgo(today, date);
  if (d < 0) throw new ToolRefusal("A task cannot be logged for a day that has not happened yet.");
  if (d > 1) throw new ToolRefusal("Through a connected application a task can be logged for today or yesterday only. "
    + "For an earlier day, ask a Team Lead to unlock that report in Nerve.");
}
const minutes = (start: string, end: string) => {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return m(end) - m(start);
};
const hm = (mins: number) => `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;

interface PendingReviews {
  daily_reports: Array<{ report_id: number; person: { name: string | null } | null; date: string; status: string; logged_minutes: number }>;
  leave_requests: Array<{ leave_id: number; person: { name: string | null } | null; type: string; starts_on: string; ends_on: string; day_type: string }>;
}
const pending = (ctx: ToolCtx) => ctx.call<PendingReviews>("GET /v1/media/mcp/reviews/pending");

export const dailyTools: AnyTool[] = [
  readTool({
    name: "get_my_daily_report",
    title: "My daily report",
    description:
      "The caller's own daily report for a day (default today): its status, the minutes logged, each task, and "
      + "whether it can be submitted. Reading it changes nothing. Always the caller's own report.",
    input: z.object({ date: zDate("The day").optional() }).strict(),
    requires: ["reports.write"], uses: ["GET /v1/media/mcp/reports/mine"],
    run: (ctx, a) => myReport(ctx, a.date ?? ctx.today),
  }),

  writeTool({
    name: "log_task",
    title: "Log a task in my daily report",
    description:
      "Add a task to the caller's own daily report: what they did, from when to when, and optionally which project, "
      + "deliverable and task category it was for. Today or yesterday only. Logging against a deliverable that has "
      + "not started moves it to in progress. If the report was already submitted, adding a task sends it back for "
      + "review.",
    input: z.object({
      date: zDate("The day the work was done").optional().describe("The day the work was done, as YYYY-MM-DD. Default today."),
      description: z.string().trim().min(3).max(500).describe("What was done."),
      start_time: zTime("When it started"), end_time: zTime("When it ended"),
      project_id: zId("project").optional(), deliverable_id: zId("deliverable").optional(),
      task_category_id: zId("task category").optional(),
      status: z.enum(["done", "in_progress", "blocked"]).optional().describe("Default done."),
      blocker_note: z.string().trim().max(300).optional().describe("Required when status is blocked: what is blocking it."),
      quantity: z.number().int().min(1).max(100000).optional(), unit: z.string().trim().max(40).optional(),
    }).strict(),
    requires: ["reports.write"],
    uses: ["GET /v1/media/mcp/reports/mine", "GET /v1/media/mcp/projects/:id", "GET /v1/media/mcp/deliverables/:id",
           "POST /v1/media/reports/:date/tasks"],
    async propose(ctx, a) {
      const date = a.date ?? ctx.today;
      assertLoggable(ctx.today, date);
      const mins = minutes(a.start_time, a.end_time);
      if (mins <= 0) throw new ToolRefusal("The end time must be after the start time.");
      if (mins > 16 * 60) throw new ToolRefusal("A single task cannot run longer than 16 hours — split it.");
      if (a.status === "blocked" && !a.blocker_note) throw new ToolRefusal("Say what is blocking the task.");
      if (a.quantity && !a.unit) throw new ToolRefusal("Give a unit when you give a quantity.");
      /* The route stores whatever ids it is sent. Reading each through the
         scoped endpoints first means a task can only be logged against work
         the caller can actually see. */
      let project: string | null = null, deliverable: string | null = null;
      if (a.deliverable_id) {
        const d = (await ctx.call<{ deliverable: { title: string; project: { id: number; name: string } } }>(
          "GET /v1/media/mcp/deliverables/:id", { params: { id: a.deliverable_id } })).deliverable;
        if (a.project_id && a.project_id !== d.project.id) throw new ToolRefusal("That deliverable is not on that project.");
        deliverable = d.title; project = d.project.name;
      } else if (a.project_id) {
        project = (await ctx.call<{ project: { name: string } }>("GET /v1/media/mcp/projects/:id", { params: { id: a.project_id } })).project.name;
      }
      const cur = await myReport(ctx, date);
      const clash = cur.tasks.find((t) => t.start_time < a.end_time && a.start_time < t.end_time);
      const resubmit = !!cur.report && ["submitted", "flagged", "approved", "auto_approved"].includes(cur.report.status);
      return {
        summary: `Log ${hm(mins)} on ${date}, ${a.start_time}–${a.end_time}: “${a.description}”`
          + (deliverable ? ` for “${deliverable}” (${project})` : project ? ` on ${project}` : "") + ".",
        details: { date, start_time: a.start_time, end_time: a.end_time, duration: hm(mins), description: a.description,
                   project, deliverable, status: a.status ?? "done" },
        warnings: [
          ...(clash ? [`This overlaps a task already logged ${clash.start_time}–${clash.end_time}.`] : []),
          ...(resubmit ? ["That day's report was already submitted; adding a task sends it back for review."] : []),
        ],
      };
    },
    async execute(ctx, a, idem) {
      const date = a.date ?? ctx.today;
      assertLoggable(ctx.today, date);
      let projectId = a.project_id;
      if (a.deliverable_id && !projectId)
        projectId = (await ctx.call<{ deliverable: { project: { id: number } } }>(
          "GET /v1/media/mcp/deliverables/:id", { params: { id: a.deliverable_id } })).deliverable.project.id;
      const r = await ctx.call<{ task: Record<string, unknown>; report_status?: string }>("POST /v1/media/reports/:date/tasks", {
        params: { date }, idempotencyKey: idem(), body: {
          description: a.description, start_time: a.start_time, end_time: a.end_time, project_id: projectId,
          deliverable_id: a.deliverable_id, task_category_id: a.task_category_id, status: a.status ?? "done",
          blocker_note: a.blocker_note ?? "", quantity: a.quantity, unit: a.unit } });
      return { task_id: Number(r.task.id), date, minutes: Number(r.task.minutes), report_status: r.report_status ?? "draft" };
    },
  }),

  writeTool({
    name: "delete_logged_task",
    title: "Remove a task from my daily report",
    description:
      "Remove one task from the caller's own daily report for today or yesterday. Use get_my_daily_report to find "
      + "the task id. If the report was already submitted, removing a task sends it back for review.",
    input: z.object({ task_id: zId("task"), date: zDate("The day the task is on").optional() }).strict(),
    requires: ["reports.write"], destructive: true,
    uses: ["GET /v1/media/mcp/reports/mine", "DELETE /v1/media/tasks/:id"],
    async propose(ctx, a) {
      const date = a.date ?? ctx.today;
      assertLoggable(ctx.today, date);
      // Found in the caller's OWN report for that day, or it is not theirs to remove.
      const t = (await myReport(ctx, date)).tasks.find((x) => x.id === a.task_id);
      if (!t) throw new ToolRefusal(`That task is not in your report for ${date}.`);
      return { summary: `Remove the task “${t.description?.text ?? ""}” (${t.start_time}–${t.end_time}) from your report for ${date}.`,
               details: { date, start_time: t.start_time, end_time: t.end_time, minutes: t.minutes }, state: { date } };
    },
    async execute(ctx, a, idem) {
      const date = a.date ?? ctx.today;
      assertLoggable(ctx.today, date);
      if (!(await myReport(ctx, date)).tasks.some((x) => x.id === a.task_id))
        return { removed: true, note: "That task is no longer in the report." };
      await ctx.call("DELETE /v1/media/tasks/:id", { params: { id: a.task_id }, body: {}, idempotencyKey: idem() });
      return { removed: true };
    },
  }),

  writeTool({
    name: "submit_daily_report",
    title: "Submit my daily report",
    description:
      "Submit the caller's own daily report for today or yesterday. It then goes to their Team Lead. Nerve checks "
      + "it as it is submitted and may flag it (for example for very long or overlapping hours); the result says so.",
    input: z.object({
      date: zDate("The day").optional(),
      note: z.string().trim().max(500).optional().describe("A note for the reviewer."),
    }).strict(),
    requires: ["reports.write"],
    uses: ["GET /v1/media/mcp/reports/mine", "POST /v1/media/reports/:date/submit"],
    async propose(ctx, a) {
      const date = a.date ?? ctx.today;
      assertLoggable(ctx.today, date);
      const cur = await myReport(ctx, date);
      if (!cur.report || !cur.tasks.length) throw new ToolRefusal("Nothing to submit — log a task first.");
      if (!cur.report.can_submit) throw new ToolRefusal("This report has already been submitted for the day.");
      return { summary: `Submit your daily report for ${date}: ${cur.tasks.length} task${cur.tasks.length === 1 ? "" : "s"}, ${hm(cur.report.logged_minutes)} logged.`,
               details: { date, tasks: cur.tasks.length, logged: hm(cur.report.logged_minutes), note: a.note ?? null },
               warnings: ["It goes to your Team Lead for review."] };
    },
    async execute(ctx, a, idem) {
      const date = a.date ?? ctx.today;
      const r = await ctx.call<{ status: string; flags?: string[] }>("POST /v1/media/reports/:date/submit",
        { params: { date }, body: { note: a.note ?? "" }, idempotencyKey: idem() });
      return { date, status: r.status, flagged_because: r.flags ?? [] };
    },
  }),

  readTool({
    name: "get_daily_report_for_review",
    title: "Open a report I have to review",
    description:
      "One crew member's submitted daily report, with its tasks, for the Team Lead or Admin who has to decide it. "
      + "Get the report id from get_pending_reviews.",
    input: z.object({ report_id: zId("daily report") }).strict(),
    requires: ["reports.review", "reports.read"], uses: ["GET /v1/media/mcp/reports/queue"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/reports/queue", { query: { report_id: a.report_id } }),
  }),

  decideTool({
    name: "review_daily_report",
    title: "Decide a daily report",
    description:
      "Approve a crew member's submitted daily report, return it to them for correction, or flag it. For a Team "
      + "Lead or Admin, on a report that is waiting in their queue (get_pending_reviews). Returning or flagging "
      + "should say why in the comment.",
    input: z.object({
      report_id: zId("daily report"),
      action: z.enum(["approve", "return", "flag"]),
      comment: z.string().trim().max(1000).optional(),
    }).strict(),
    requires: ["reports.review", "reports.read"],
    uses: ["GET /v1/media/mcp/reviews/pending", "POST /v1/media/reports/:id/review"],
    async propose(ctx, a) {
      if (a.action !== "approve" && !a.comment) throw new ToolRefusal("Say why the report is being returned or flagged.");
      const r = (await pending(ctx)).daily_reports.find((x) => x.report_id === a.report_id);
      if (!r) throw new ToolRefusal("That report is not waiting for your decision.");
      const verb = { approve: "Approve", return: "Return", flag: "Flag" }[a.action];
      return { summary: `${verb} ${r.person?.name ?? "the"}'s daily report for ${r.date} (${hm(r.logged_minutes)} logged)`
                 + (a.comment ? `: “${a.comment}”` : "") + ".",
               details: { person: r.person?.name ?? null, date: r.date, logged: hm(r.logged_minutes), action: a.action, comment: a.comment ?? null },
               warnings: ["The decision is recorded in the person's name."] };
    },
    execute: (ctx, a, idem) => ctx.call("POST /v1/media/reports/:id/review", { params: { id: a.report_id },
      idempotencyKey: idem(), body: { action: a.action, comment: a.comment ?? "" } }),
  }),

  // ── Leave ─────────────────────────────────────────────────────────────────
  readTool({
    name: "get_my_leave",
    title: "My leave requests",
    description: "The caller's own leave requests, newest first, with status and any decision note.",
    input: z.object({}).strict(),
    requires: ["leave.read"], uses: ["GET /v1/media/mcp/leave"],
    run: (ctx) => ctx.call("GET /v1/media/mcp/leave"),
  }),

  writeTool({
    name: "request_leave",
    title: "Request leave",
    description:
      "File a leave request for the caller. It goes to whoever decides their leave (their Team Lead, or an Admin for "
      + "a Team Lead). Get leave_type_id from get_lookups. Leave cannot start in the past.",
    input: z.object({
      leave_type_id: zId("leave type"),
      starts_on: zDate("First day of leave"), ends_on: zDate("Last day of leave"),
      day_type: z.enum(["full", "half_morning", "half_afternoon"]).optional().describe("Default full."),
      reason: z.string().trim().min(3).max(500),
      replacement_user_id: zUserId("the colleague covering").optional(),
      remarks: z.string().trim().max(500).optional(),
    }).strict(),
    requires: ["leave.request"],
    uses: ["GET /v1/media/mcp/lookups", "GET /v1/media/mcp/leave", "GET /v1/media/mcp/people", "POST /v1/media/leave"],
    async propose(ctx, a) {
      if (a.ends_on < a.starts_on) throw new ToolRefusal("Leave end must be on or after the start.");
      if (a.starts_on < ctx.today && ctx.me.user.media_role !== "admin") throw new ToolRefusal("Leave date cannot be in the past.");
      const type = (await ctx.call<{ leave_types: Array<{ id: number; name: string }> }>("GET /v1/media/mcp/lookups"))
        .leave_types.find((t) => t.id === a.leave_type_id);
      if (!type) throw new ToolRefusal("That leave type id is not in Nerve. Use get_lookups to find one.");
      let cover: string | null = null;
      if (a.replacement_user_id) {
        const people = (await ctx.call<{ people: Array<{ id: string; name: string }> }>("GET /v1/media/mcp/people", { query: { limit: 100 } })).people;
        cover = people.find((p) => p.id === a.replacement_user_id)?.name ?? null;
        if (!cover) throw new ToolRefusal("That replacement is not an active Media Crew member. Use search_people.");
      }
      const mine = (await ctx.call<{ my_requests: Array<{ starts_on: string; ends_on: string; status: string }> }>("GET /v1/media/mcp/leave")).my_requests;
      const overlap = mine.find((l) => ["pending", "approved"].includes(l.status) && l.starts_on <= a.ends_on && a.starts_on <= l.ends_on);
      const days = Math.round((Date.parse(a.ends_on) - Date.parse(a.starts_on)) / 86_400_000) + 1;
      return {
        summary: `Request ${type.name} leave from ${a.starts_on} to ${a.ends_on} (${days} day${days === 1 ? "" : "s"}`
          + `${a.day_type && a.day_type !== "full" ? `, ${a.day_type.replace("_", " ")}` : ""}): “${a.reason}”`
          + (cover ? `, covered by ${cover}` : "") + ".",
        details: { type: type.name, starts_on: a.starts_on, ends_on: a.ends_on, day_type: a.day_type ?? "full",
                   reason: a.reason, covered_by: cover },
        warnings: [...(overlap ? [`You already have ${overlap.status} leave from ${overlap.starts_on} to ${overlap.ends_on} that overlaps this.`] : []),
                   "Whoever decides your leave is notified."],
      };
    },
    async execute(ctx, a, idem) {
      const r = await ctx.call<{ leave: Record<string, unknown> }>("POST /v1/media/leave", { idempotencyKey: idem(), body: {
        leave_type_id: a.leave_type_id, starts_on: a.starts_on, ends_on: a.ends_on, day_type: a.day_type ?? "full",
        reason: a.reason, replacement_user_id: a.replacement_user_id, remarks: a.remarks ?? "" } });
      return { leave_id: Number(r.leave.id), status: r.leave.status };
    },
  }),

  writeTool({
    name: "cancel_leave_request",
    title: "Cancel my leave request",
    description: "Cancel one of the caller's own leave requests while it is still pending. Decided leave is not cancelled here.",
    input: z.object({ leave_id: zId("leave request") }).strict(),
    requires: ["leave.request"], destructive: true,
    uses: ["GET /v1/media/mcp/leave", "POST /v1/media/leave/:id/cancel"],
    async propose(ctx, a) {
      const l = (await ctx.call<{ my_requests: Array<{ id: number; type: string; starts_on: string; ends_on: string; status: string }> }>(
        "GET /v1/media/mcp/leave")).my_requests.find((x) => x.id === a.leave_id);
      if (!l) throw new ToolRefusal("That is not one of your leave requests.");
      if (l.status !== "pending") throw new ToolRefusal("Only a pending leave request can be cancelled.");
      return { summary: `Cancel your pending ${l.type} leave request for ${l.starts_on} to ${l.ends_on}.`,
               details: { type: l.type, starts_on: l.starts_on, ends_on: l.ends_on } };
    },
    execute: (ctx, a, idem) => ctx.call("POST /v1/media/leave/:id/cancel", { params: { id: a.leave_id }, body: {}, idempotencyKey: idem() }),
  }),

  decideTool({
    name: "decide_leave",
    title: "Decide a leave request",
    description:
      "Approve or reject a leave request that is waiting for the caller's decision (get_pending_reviews lists them). "
      + "A Team Lead decides for employees on a team they lead; a Team Lead's own leave goes to an Admin; nobody but "
      + "an Admin decides their own.",
    input: z.object({
      leave_id: zId("leave request"), decision: z.enum(["approved", "rejected"]),
      note: z.string().trim().max(500).optional().describe("A note to the person; say why when rejecting."),
    }).strict(),
    requires: ["leave.decide"],
    uses: ["GET /v1/media/mcp/reviews/pending", "POST /v1/media/leave/:id/decision"],
    async propose(ctx, a) {
      if (a.decision === "rejected" && !a.note) throw new ToolRefusal("Say why the leave is being rejected.");
      const l = (await pending(ctx)).leave_requests.find((x) => x.leave_id === a.leave_id);
      if (!l) throw new ToolRefusal("That leave request is not waiting for your decision.");
      return { summary: `${a.decision === "approved" ? "Approve" : "Reject"} ${l.person?.name ?? "the"}'s ${l.type} leave, ${l.starts_on} to ${l.ends_on}`
                 + (a.note ? `: “${a.note}”` : "") + ".",
               details: { person: l.person?.name ?? null, type: l.type, starts_on: l.starts_on, ends_on: l.ends_on,
                          decision: a.decision, note: a.note ?? null },
               warnings: ["The decision is recorded in the person's name and they are notified."] };
    },
    async execute(ctx, a, idem) {
      // Still pending and still theirs to decide — or somebody has already decided it.
      if (!(await pending(ctx)).leave_requests.some((x) => x.leave_id === a.leave_id)) {
        throw new ToolRefusal("That leave request is no longer waiting for your decision — it has already been decided "
          + "(possibly by this same confirmation). Nothing further was changed.");
      }
      return ctx.call("POST /v1/media/leave/:id/decision", { params: { id: a.leave_id }, idempotencyKey: idem(),
        body: { decision: a.decision, note: a.note ?? "" } });
    },
  }),
];
