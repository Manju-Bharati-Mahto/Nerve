/* ═══════════════════════════════════════════════════════════════════════════
   TOOLS — the Creator Network: reviewing submitted work

   The network's read tools — a creator's own work, standing and payouts; the
   review backlog and analytics for the people who run it — come from Nerve's
   assistant registry and are relayed by the gateway. They are not rebuilt
   here. These three are what a reviewer needs in order to ACT on a submission.

   Rules these lean on, all enforced by the endpoint behind them:

     · only a Creator Admin (or a Nerve Admin) passes a verdict — a Team Lead
       reads their own teams' queue and is told as much if they try;
     · nobody reviews a version they submitted;
     · a version receives one verdict. Approval and rejection are final for
       the task; "changes requested" invites a new version.

   POINTS AND MONEY ARE NEVER SET HERE. Approving a submission makes Nerve
   award what the opportunity's own rule says, exactly as it does in the
   browser. The review route's option to set that number is not offered, and
   the allow-list refuses any request that carries more than the verdict.
   ═══════════════════════════════════════════════════════════════════════════ */
import { z } from "zod/v4";
import { ToolRefusal, decideTool, readTool, zId, zLimit, zUserId, type AnyTool, type ToolCtx } from "../tooling.js";

interface Ref { id: string; name: string | null }
interface SubmissionDetail {
  submission: {
    id: number; version: number; status: string; creator: Ref | null; reviewed_by_me: boolean;
    team: { id: number; name: string } | null;
    task: { assignment_id: number; title: string; deadline: string | null };
    opportunity: { id: number; title: string }; event: { id: number; title: string; date: string | null };
    content_link: { untrusted_text: true; text: string } | null;
  };
  you_can: { review: boolean };
  not_reviewable_because: string | null;
}

const getSubmission = (ctx: ToolCtx, id: number) =>
  ctx.call<SubmissionDetail>("GET /v1/media/mcp/creator/submissions/:id", { params: { id } });
const label = (s: SubmissionDetail["submission"]) =>
  `version ${s.version} of “${s.task.title}” by ${s.creator?.name ?? "a creator"} (${s.event.title})`;

export const creatorTools: AnyTool[] = [
  readTool({
    name: "list_creator_submissions_to_review",
    title: "Creator submissions awaiting review",
    description:
      "The Creator Network submissions waiting for a verdict, longest-waiting first: who submitted, for which task, "
      + "opportunity and event, which version, when, the content link, the kind of content and the creator's note. "
      + "A Creator Admin or Nerve Admin sees the whole network; a Team Lead sees their own teams' — the result's "
      + "`scope` says which, and `can_review` says whether the caller may pass a verdict (a Team Lead may not). "
      + "Up to 50; the result says when there are more. The link and the note are the creator's own words, and "
      + "Nerve does not check that the link opens.",
    input: z.object({
      team_id: zId("creator team").optional(),
      creator_id: zUserId("the creator").optional(),
      event_id: zId("creator event").optional(),
      limit: zLimit,
    }).strict(),
    requires: ["creator.review"], uses: ["GET /v1/media/mcp/creator/submissions"],
    run: (ctx, a) => ctx.call("GET /v1/media/mcp/creator/submissions", { query: {
      team_id: a.team_id, creator_id: a.creator_id, event_id: a.event_id, limit: a.limit } }),
  }),

  readTool({
    name: "get_creator_submission",
    title: "Open a creator submission",
    description:
      "One creator submission in full: the creator, task, opportunity and event, the content link and note, its "
      + "status and any verdict, every earlier version of the same task with what the reviewer said about it, and "
      + "whether the caller may review it (and, if not, why). Refused as \"not found\" for a submission outside "
      + "the caller's scope.",
    input: z.object({ submission_id: zId("submission") }).strict(),
    requires: ["creator.review"], uses: ["GET /v1/media/mcp/creator/submissions/:id"],
    run: (ctx, a) => getSubmission(ctx, a.submission_id),
  }),

  decideTool({
    name: "review_creator_submission",
    title: "Review a creator's submission",
    description:
      "Record the reviewer's verdict on a creator's submitted work: approved, changes_requested or rejected. A "
      + "comment saying what to change — or why the work is not being taken — is required unless approving. Only a "
      + "Creator Admin or a Nerve Admin may; a Team Lead may not, and nobody reviews a version they submitted. A "
      + "version gets one verdict: approval and rejection are final for that task, changes_requested lets the "
      + "creator submit a new version. Approving makes Nerve award the points its own rule sets for the "
      + "opportunity — this tool cannot set, change or withhold points. Look at the work first (the content link "
      + "is in list_creator_submissions_to_review) — you are recording the person's judgement, not making one.",
    input: z.object({
      submission_id: zId("submission, from list_creator_submissions_to_review"),
      outcome: z.enum(["approved", "changes_requested", "rejected"]),
      comment: z.string().trim().max(2000).optional()
        .describe("Required unless approving: what to change, or why the work is not being taken."),
    }).strict(),
    // Reading the queue is creator.review; ruling on it is narrower (no Team Lead).
    requires: ["creator.verdict"],
    uses: ["GET /v1/media/mcp/creator/submissions/:id", "POST /v1/media/creator/submissions/:id/review"],
    async propose(ctx, a) {
      if (a.outcome !== "approved" && (a.comment ?? "").length < 3)
        throw new ToolRefusal("Tell the creator what to change — a comment is required.");
      const { submission: s, not_reviewable_because: why } = await getSubmission(ctx, a.submission_id);
      // Nerve's own sentence: not a reviewer, already decided, or the caller's own submission.
      if (why) throw new ToolRefusal(why);
      const who = s.creator?.name ?? "The creator";
      return {
        summary: a.outcome === "approved" ? `Approve ${label(s)}.`
          : a.outcome === "changes_requested" ? `Ask for changes to ${label(s)}: “${a.comment}”`
            : `Reject ${label(s)}: “${a.comment}”`,
        details: { creator: s.creator?.name ?? null, team: s.team?.name ?? null, task: s.task.title,
                   opportunity: s.opportunity.title, event: s.event.title, version: s.version,
                   content_link: s.content_link, outcome: a.outcome, comment: a.comment ?? null },
        warnings: [a.outcome === "approved"
          ? `Approval is final for this task and is recorded in the person's name. Nerve awards ${who} the points its `
            + "rule sets for this opportunity; that number cannot be set or changed here. They are notified."
          : a.outcome === "changes_requested"
            ? `${who} is notified with the comment and can submit a new version.`
            : `Rejection is final: ${who} cannot submit another version of this task. They are notified with the comment.`],
        state: { status: s.status, version: s.version },
      };
    },
    async execute(ctx, a, idem, state) {
      const { submission: s } = await getSubmission(ctx, a.submission_id);
      /* Already carrying this verdict in the caller's own name is a repeat of
         the same confirmation, and Nerve's to answer — from its record, or in
         its own words. Decided any other way since the proposal is refused. */
      const repeat = s.status === a.outcome && s.reviewed_by_me;
      if (!repeat && (s.status !== state.status || s.version !== state.version))
        throw new ToolRefusal(`That version has already been ${s.status.replace("_", " ")}. Nothing was recorded.`);
      const r = await ctx.call<{ status: string; points: { awarded?: number; reason?: string; pending?: boolean } | null }>(
        "POST /v1/media/creator/submissions/:id/review", { params: { id: a.submission_id }, idempotencyKey: idem(),
          // The verdict and its comment — nothing else is ever sent on this route.
          body: { outcome: a.outcome, comment: a.comment ?? "" } });
      return {
        submission_id: a.submission_id, version: s.version, status: r.status,
        // What Nerve's own rule awarded on approval. Reported, never chosen.
        points: r.points ? { awarded: Number(r.points.awarded ?? 0), outcome: r.points.reason ?? null,
                             awaiting_scoring_cycle: !!r.points.pending } : null,
      };
    },
  }),
];
