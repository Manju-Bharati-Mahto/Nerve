/* ═══════════════════════════════════════════════════════════════════════════
   TOOLS — deliverables: finding them, working them, reviewing them

   The lifecycle is Nerve's: assigned → in progress → a version is submitted
   → a reviewer approves it or asks for changes → it is delivered → it is
   signed off; dispatch is the Coordinator's and is separate. Three rules these
   tools lean on, all enforced by the endpoints behind them:

     · nobody reviews work they are on, or a version they submitted;
     · nobody signs off a hand-over they made themselves;
     · finished work keeps the owner and the dates it finished with.
   ═══════════════════════════════════════════════════════════════════════════ */
import { z } from "zod/v4";
import {
  ToolRefusal, decideTool, readTool, writeTool, zDate, zId, zLimit, zPriority, zUserId,
  type AnyTool, type ToolCtx,
} from "../tooling.js";
import { assignableNames, type Ref } from "./projects.js";

interface DeliverableDetail {
  deliverable: {
    id: number; title: string; type: string; needs_review: boolean;
    project: { id: number; code: string; name: string }; owner: Ref | null; team: Ref[];
    status: string; approval_status: string; dispatch_status: string; priority: string;
    due_date: string | null; scheduled_date: string | null;
  };
  versions: Array<{ version: number; drive_url: string | null; submitted_by: Ref | null; review_status: string }>;
  you_can: { submit_version: boolean; review: boolean; mark_delivered: boolean; sign_off: boolean; assign: boolean };
  not_ready_to_deliver_because: string | null;
}

export const getDeliverable = (ctx: ToolCtx, id: number) =>
  ctx.call<DeliverableDetail>("GET /v1/media/mcp/deliverables/:id", { params: { id } });
const label = (d: DeliverableDetail["deliverable"]) => `“${d.title}” on ${d.project.name} (${d.project.code})`;
const DELIVERABLE_STATUS = z.enum(["not_started", "in_progress", "in_review", "changes_requested", "approved",
                                   "delivered", "not_required", "cancelled"]);
const DRIVE = /^https:\/\/(drive|docs)\.google\.com\//;

export const deliverableTools: AnyTool[] = [
  readTool({
    name: "search_deliverables",
    title: "Search deliverables",
    description:
      "Find deliverables by title or project, owner, status or due date; or only overdue ones. `mine: true` returns "
      + "what the caller owns or works on. Scope follows projects: the department for an Admin, Team Lead or "
      + "Coordinator, otherwise the caller's own projects — the result says which. Cancelled and not-required "
      + "deliverables are left out unless asked for by status.",
    input: z.object({
      q: z.string().trim().max(120).optional().describe("Part of the deliverable's title, or its project's name or code."),
      project_id: zId("project").optional(),
      mine: z.boolean().optional().describe("Only deliverables the caller owns or is on the team of."),
      owner_id: z.union([z.literal("unassigned"), zUserId("the owner")]).optional().describe("An owner's id, or \"unassigned\"."),
      status: z.array(DELIVERABLE_STATUS).max(8).optional(),
      due_from: zDate("Due on or after").optional(),
      due_to: zDate("Due on or before").optional(),
      overdue_only: z.boolean().optional().describe("Only work that is past its due date and not yet approved or delivered."),
      limit: zLimit,
    }).strict(),
    requires: ["projects.read"], uses: ["GET /v1/media/mcp/deliverables"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/deliverables", { query: {
      q: a.q, project_id: a.project_id, mine: a.mine, owner_id: a.owner_id, status: a.status?.join(","),
      due_from: a.due_from, due_to: a.due_to, overdue_only: a.overdue_only, limit: a.limit } }),
  }),

  readTool({
    name: "get_deliverable",
    title: "Open a deliverable",
    description:
      "One deliverable in full: owner and team, status, due and scheduled dates, every submitted version with its "
      + "Drive link and review outcome, dispatch state, and what the caller may do next (submit a version, review, "
      + "mark delivered, sign off, assign). Drive links are stored as given — Nerve does not check that they open.",
    input: z.object({ deliverable_id: zId("deliverable") }).strict(),
    requires: ["projects.read"], uses: ["GET /v1/media/mcp/deliverables/:id"],
    run: (ctx, a) => getDeliverable(ctx, a.deliverable_id),
  }),

  readTool({
    name: "get_pending_reviews",
    title: "What is waiting for my decision",
    description:
      "Everything waiting for the caller's decision: versions to review, delivered work to sign off, daily reports "
      + "to review and leave requests to decide. Only items the caller is actually allowed to decide are listed — "
      + "never work they are on, a version they submitted, or their own request. Empty for someone who is not a "
      + "Team Lead or Admin.",
    input: z.object({}).strict(),
    requires: ["media.read"], uses: ["GET /v1/media/mcp/reviews/pending"],
    run: (ctx) => ctx.call("GET /v1/media/mcp/reviews/pending"),
  }),

  writeTool({
    name: "update_deliverable",
    title: "Edit a deliverable",
    description:
      "Change a deliverable's title, priority, estimated hours, quantity target, brief (spec_notes) or due date. "
      + "A due date is the project lead's or an Admin's to move, and a reason can be recorded with it. Finished "
      + "work keeps its dates. To change who does it use assign_deliverable; to put it on a day use schedule_deliverable.",
    input: z.object({
      deliverable_id: zId("deliverable"),
      title: z.string().trim().min(1).max(160).optional(),
      priority: zPriority.optional(),
      estimated_hours: z.number().min(0).max(999).optional(),
      quantity_target: z.number().int().min(0).max(100000).optional(),
      spec_notes: z.string().trim().max(2000).optional(),
      due_date: zDate("New due date").optional(),
      due_date_reason: z.string().trim().max(300).optional().describe("Why the due date is moving."),
    }).strict(),
    requires: ["projects.work"],
    uses: ["GET /v1/media/mcp/deliverables/:id", "PATCH /v1/media/deliverables/:id", "PATCH /v1/media/deliverables/:id/due-date"],
    async propose(ctx, a) {
      const { deliverable_id, due_date, due_date_reason, ...plan } = a;
      const keys = Object.keys(plan).filter((k) => (plan as Record<string, unknown>)[k] !== undefined);
      if (!keys.length && !due_date) throw new ToolRefusal("Say what to change: title, priority, estimated hours, quantity, brief or due date.");
      if (due_date_reason && !due_date) throw new ToolRefusal("due_date_reason only applies when a new due_date is given.");
      const { deliverable: d } = await getDeliverable(ctx, deliverable_id);
      const was: Record<string, unknown> = { title: d.title, priority: d.priority };
      const changes = [
        ...keys.map((k) => ({ field: k.replace(/_/g, " "), from: was[k] ?? "(current)", to: (plan as Record<string, unknown>)[k] })),
        ...(due_date ? [{ field: "due date", from: d.due_date ?? "none", to: due_date }] : []),
      ];
      return { summary: `Edit ${label(d)}: ${changes.map((c) => `${c.field} → ${String(c.to)}`).join("; ")}.`,
               details: { deliverable: label(d), changes, due_date_reason: due_date_reason ?? null } };
    },
    async execute(ctx, a, idem) {
      const { deliverable_id, due_date, due_date_reason, ...plan } = a;
      const body = Object.fromEntries(Object.entries(plan).filter(([, v]) => v !== undefined));
      let d: Record<string, unknown> | null = null;
      if (Object.keys(body).length)
        d = (await ctx.call<{ deliverable: Record<string, unknown> }>("PATCH /v1/media/deliverables/:id",
          { params: { id: deliverable_id }, body, idempotencyKey: idem("plan") })).deliverable;
      if (due_date)
        d = (await ctx.call<{ deliverable: Record<string, unknown> }>("PATCH /v1/media/deliverables/:id/due-date",
          { params: { id: deliverable_id }, body: { due_date, reason: due_date_reason ?? "" }, idempotencyKey: idem("due") })).deliverable;
      return { deliverable: { id: deliverable_id, title: d?.title, priority: d?.priority, status: d?.status } };
    },
  }),

  writeTool({
    name: "schedule_deliverable",
    title: "Put a deliverable on a day",
    description:
      "Schedule a deliverable for a date, which puts it in its owner's assignments for that day; or clear the date to "
      + "send it back to the project's backlog. The deliverable must have an owner first. For the project's Team "
      + "Lead, owner/PM or an Admin.",
    input: z.object({
      deliverable_id: zId("deliverable"),
      scheduled_date: zDate("The day to do it").nullable().describe("The day, as YYYY-MM-DD, or null to unschedule."),
    }).strict(),
    requires: ["projects.work"],
    uses: ["GET /v1/media/mcp/deliverables/:id", "POST /v1/media/deliverables/:id/schedule"],
    async propose(ctx, a) {
      const { deliverable: d } = await getDeliverable(ctx, a.deliverable_id);
      if (a.scheduled_date && !d.owner) throw new ToolRefusal("Assign an owner before scheduling this deliverable.");
      if ((d.scheduled_date ?? null) === a.scheduled_date)
        throw new ToolRefusal(a.scheduled_date ? `It is already scheduled for ${a.scheduled_date}.` : "It is not scheduled.");
      return {
        summary: a.scheduled_date
          ? `Schedule ${label(d)} for ${a.scheduled_date}, in ${d.owner?.name ?? "the owner"}'s day.`
          : `Take ${label(d)} off ${d.scheduled_date} and return it to the backlog.`,
        details: { deliverable: label(d), owner: d.owner?.name ?? null, from: d.scheduled_date, to: a.scheduled_date },
        warnings: a.scheduled_date && d.owner ? [`${d.owner.name ?? "The owner"} is notified.`] : [],
      };
    },
    async execute(ctx, a, idem) {
      const r = await ctx.call<{ deliverable: Record<string, unknown> }>("POST /v1/media/deliverables/:id/schedule",
        { params: { id: a.deliverable_id }, body: { scheduled_date: a.scheduled_date }, idempotencyKey: idem() });
      return { deliverable: { id: a.deliverable_id, title: r.deliverable.title, scheduled_date: a.scheduled_date } };
    },
  }),

  writeTool({
    name: "assign_deliverable",
    title: "Set who owns a deliverable",
    description:
      "Make a Media Crew member the accountable owner of a deliverable. If someone already owns it this is a "
      + "reassignment and both people are told; delivered or dispatched work cannot change hands. This sets the owner "
      + "only — to also give the work dates and put it in people's day, use assign_work.",
    input: z.object({ deliverable_id: zId("deliverable"), user_id: zUserId("the new owner") }).strict(),
    requires: ["work.assign"],
    uses: ["GET /v1/media/mcp/deliverables/:id", "GET /v1/media/members/assignable", "POST /v1/media/deliverables/:id/assignee"],
    async propose(ctx, a) {
      const { deliverable: d, you_can } = await getDeliverable(ctx, a.deliverable_id);
      if (!you_can.assign) throw new ToolRefusal("You can assign this deliverable only on a project you are part of.");
      const name = (await assignableNames(ctx, [a.user_id])).get(a.user_id);
      if (d.owner?.id === a.user_id) throw new ToolRefusal(`${name} already owns ${label(d)}.`);
      return {
        summary: d.owner
          ? `Reassign ${label(d)} from ${d.owner.name ?? "its current owner"} to ${name}.`
          : `Assign ${label(d)} to ${name}.`,
        details: { deliverable: label(d), from: d.owner?.name ?? "nobody", to: name },
        warnings: [d.owner ? `${d.owner.name ?? "The current owner"} and ${name} are both told.` : `${name} is notified.`],
        state: { owner: d.owner?.id ?? null },
      };
    },
    async execute(ctx, a, idem, state) {
      const { deliverable: d } = await getDeliverable(ctx, a.deliverable_id);
      const now = d.owner?.id ?? null;
      // Already done (a repeat of the same confirmation) is success, not a conflict.
      if (now !== a.user_id && now !== (state.owner ?? null))
        throw new ToolRefusal("That deliverable changed hands since you confirmed. Nothing was changed — propose it again.");
      return ctx.call("POST /v1/media/deliverables/:id/assignee", { params: { id: a.deliverable_id }, idempotencyKey: idem(),
        body: { kind: "crew", user_id: a.user_id, ...(now && now !== a.user_id ? { confirm_reassign: true } : {}) } });
    },
  }),

  writeTool({
    name: "submit_deliverable_version",
    title: "Submit a version for review",
    description:
      "Submit a Google Drive or Google Docs link as the next version of a deliverable. It goes to review and its "
      + "reviewer is told. For the people assigned to the deliverable, or the project's Team Lead or an Admin acting "
      + "for them. The link must already exist — this does not upload anything.",
    input: z.object({
      deliverable_id: zId("deliverable"),
      drive_url: z.string().trim().max(600).regex(DRIVE, "The link must be a Google Drive or Google Docs link (https://drive.google.com/… or https://docs.google.com/…).")
        .describe("The Google Drive or Google Docs link to the work."),
      note: z.string().trim().max(1000).optional().describe("A note for the reviewer."),
    }).strict(),
    requires: ["work.submit"],
    uses: ["GET /v1/media/mcp/deliverables/:id", "POST /v1/media/deliverables/:id/versions"],
    async propose(ctx, a) {
      const { deliverable: d, versions, you_can } = await getDeliverable(ctx, a.deliverable_id);
      if (!you_can.submit_version)
        throw new ToolRefusal(["not_started", "in_progress", "in_review", "changes_requested"].includes(d.status)
          ? "Only the people assigned to this deliverable, the project's Team Lead or an Admin may submit a version."
          : `This deliverable is ${d.status.replace(/_/g, " ")}; a version cannot be submitted on it.`);
      const next = (versions[0]?.version ?? 0) + 1;
      return { summary: `Submit version ${next} of ${label(d)} for review, with the link ${a.drive_url}.`,
               details: { deliverable: label(d), version: next, link: a.drive_url, note: a.note ?? null },
               warnings: ["Its reviewer is notified. A submitted version cannot be edited or withdrawn."],
               state: { next } };
    },
    async execute(ctx, a, idem) {
      const r = await ctx.call<{ version: Record<string, unknown> }>("POST /v1/media/deliverables/:id/versions",
        { params: { id: a.deliverable_id }, body: { drive_url: a.drive_url, note: a.note ?? "" }, idempotencyKey: idem() });
      return { version: Number(r.version.version_no), status: "in_review" };
    },
  }),

  writeTool({
    name: "mark_deliverable_delivered",
    title: "Mark a deliverable delivered",
    description:
      "Mark a deliverable as delivered. Allowed once its latest version is approved (or straight from work in "
      + "progress for a type that needs no review). Whoever signs it off is told. For the people assigned to it, "
      + "or the project's Team Lead or an Admin.",
    input: z.object({ deliverable_id: zId("deliverable") }).strict(),
    requires: ["work.submit"],
    uses: ["GET /v1/media/mcp/deliverables/:id", "POST /v1/media/deliverables/:id/deliver"],
    async propose(ctx, a) {
      const { deliverable: d, you_can, not_ready_to_deliver_because: why } = await getDeliverable(ctx, a.deliverable_id);
      if (d.status === "delivered") throw new ToolRefusal(`${label(d)} is already delivered.`);
      if (!you_can.mark_delivered)
        throw new ToolRefusal(why ?? "Only the people assigned to this deliverable, the project's Team Lead or an Admin may mark it delivered.");
      return { summary: `Mark ${label(d)} as delivered.`, details: { deliverable: label(d), from: d.status },
               warnings: ["It then waits for sign-off by a Team Lead or Admin who did not work on it."] };
    },
    execute: (ctx, a, idem) => ctx.call("POST /v1/media/deliverables/:id/deliver",
      { params: { id: a.deliverable_id }, body: {}, idempotencyKey: idem() }),
  }),

  decideTool({
    name: "review_deliverable",
    title: "Review a submitted version",
    description:
      "Approve the latest submitted version of a deliverable, or ask for changes. For a Team Lead or Admin who is "
      + "not working on it and did not submit that version. Approving hands it to dispatch; asking for changes sends "
      + "it back to the team with the comment, which is required. Look at the work first (get_deliverable gives the "
      + "link) — you are recording the person's judgement, not making one.",
    input: z.object({
      deliverable_id: zId("deliverable"),
      outcome: z.enum(["approved", "changes_requested"]),
      comment: z.string().trim().max(1500).optional().describe("Required when asking for changes: what needs to change."),
    }).strict(),
    requires: ["review.decide"],
    uses: ["GET /v1/media/mcp/deliverables/:id", "POST /v1/media/deliverables/:id/review"],
    async propose(ctx, a) {
      if (a.outcome === "changes_requested" && !a.comment) throw new ToolRefusal("Say what needs to change.");
      const { deliverable: d, versions, you_can } = await getDeliverable(ctx, a.deliverable_id);
      const v = versions[0];
      if (!v) throw new ToolRefusal("No version to review — the owner submits one first.");
      if (!you_can.review && !(a.outcome === "changes_requested" && v.review_status === "approved" && d.status === "approved"))
        throw new ToolRefusal(v.review_status !== "pending"
          ? "There is no version waiting for review."
          : "You cannot review this deliverable: a reviewer is a Team Lead or Admin who is not working on it and did not submit this version.");
      return {
        summary: a.outcome === "approved"
          ? `Approve version ${v.version} of ${label(d)}, submitted by ${v.submitted_by?.name ?? "the team"}.`
          : `Ask for changes to version ${v.version} of ${label(d)}: “${a.comment}”`,
        details: { deliverable: label(d), version: v.version, submitted_by: v.submitted_by?.name ?? null,
                   link: v.drive_url, outcome: a.outcome, comment: a.comment ?? null },
        warnings: [a.outcome === "approved"
          ? "Approval is recorded in the person's name and queues the work for dispatch. Everyone on it is told."
          : "It goes back to the team's active work. Everyone on it is told, with the comment."],
        state: { version: v.version },
      };
    },
    async execute(ctx, a, idem, state) {
      const { versions } = await getDeliverable(ctx, a.deliverable_id);
      if ((versions[0]?.version ?? 0) !== state.version)
        throw new ToolRefusal("A newer version was submitted since you confirmed. Nothing was recorded — review that version instead.");
      return ctx.call("POST /v1/media/deliverables/:id/review", { params: { id: a.deliverable_id }, idempotencyKey: idem(),
        body: { outcome: a.outcome, comment: a.comment ?? "" } });
    },
  }),

  decideTool({
    name: "sign_off_delivered",
    title: "Sign off delivered work",
    description:
      "Sign off a deliverable that has been marked delivered, or send it back. For a Team Lead or Admin who did not "
      + "work on it and did not deliver it. Sending it back needs a note saying what to fix, returns it to the team "
      + "and pulls it out of dispatch.",
    input: z.object({
      deliverable_id: zId("deliverable"),
      decision: z.enum(["approved", "changes_requested", "rejected"]),
      note: z.string().trim().max(1500).optional().describe("Required when sending it back: what needs to change."),
    }).strict(),
    requires: ["review.decide"],
    uses: ["GET /v1/media/mcp/deliverables/:id", "POST /v1/media/deliverables/:id/approval"],
    async propose(ctx, a) {
      if (a.decision !== "approved" && !a.note) throw new ToolRefusal("Say what needs to change.");
      const { deliverable: d, you_can } = await getDeliverable(ctx, a.deliverable_id);
      if (d.status !== "delivered")
        throw new ToolRefusal("This deliverable has not been delivered — review its submitted version instead.");
      if (!you_can.sign_off)
        throw new ToolRefusal("You cannot sign this off: it takes a Team Lead or Admin who did not work on it and did not deliver it.");
      return {
        summary: a.decision === "approved" ? `Sign off ${label(d)}.` : `Send ${label(d)} back after delivery: “${a.note}”`,
        details: { deliverable: label(d), decision: a.decision, note: a.note ?? null },
        warnings: [a.decision === "approved"
          ? "The sign-off is recorded in the person's name. Everyone on it is told."
          : "It returns to the team's active work and leaves the dispatch queue. Everyone on it is told, with the note."],
      };
    },
    async execute(ctx, a, idem) {
      const r = await ctx.call<{ deliverable: Record<string, unknown> }>("POST /v1/media/deliverables/:id/approval",
        { params: { id: a.deliverable_id }, idempotencyKey: idem(), body: { approval_status: a.decision, note: a.note ?? "" } });
      return { deliverable: { id: a.deliverable_id, title: r.deliverable.title, status: r.deliverable.status,
                              approval_status: r.deliverable.approval_status } };
    },
  }),
];
