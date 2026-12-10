/**
 * Content Desk API — /api/content-desk/* (session; content team + super admin)
 * and the public lead form /api/v1/public/content-leads/:token.
 * See docs/CONTENT_DESK_ARCHITECTURE.md §8.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import express from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { config } from "../config.js";
import { createEntry } from "../db.js";
import {
  addPhoto, assign, bookingsFor, createLead, createSeries, deleteLead, deletePhoto, DeskError, getAssignment,
  getLead, getPhoto, getReport, leadLinkToken, listActivity, listDeskPeople, listLeads, listNotifications,
  listPhotos, listReports, listSeries, markNotificationsRead, reportHours, resubmitDueAt, saveReportText,
  setNoPhotos, setPhotoFolder, setReportHours, setReportState, statRows, unassign, updateLead, updateSeries,
  type LeadInput, type ReportRow,
} from "./db.js";
import {
  appendTrackerRow, completeContentGoogleConnect, ContentGoogleError, contentDrive, contentGoogleAuthUrl,
  contentGoogleStatus, disconnectContentGoogle, saveContentGoogleClient, setContentExpectedAccount,
  useContentPhotoFolder, useTrackerSheet, verifyContentGoogleState,
} from "./google.js";
import { deskLink, emailOf, fmtIst, notify, notifyManagers } from "./notify.js";
import {
  ASSIGNMENT_ROLES, DOMAINS, LEAD_SOURCES, asPriority, checklistMissing, entryTypeFor, findClashes, istDay,
  personStats, seriesComplete, trackerRow, transition, workOrder, type ReportAction,
} from "./rules.js";
import { driveFolderLink } from "../outreach-video/drive-connection.js";

interface Helpers {
  asyncHandler: (fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => void;
  sendError: (res: express.Response, status: number, message: string) => void;
}

interface DeskUser { id: string; name: string; role: string; team: string | null; manager: boolean }

const P = "/api/content-desk";
const PHOTO_DIR = path.join(os.tmpdir(), "nerve-content-desk-photos");
fs.mkdirSync(PHOTO_DIR, { recursive: true });
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/gif"]);

const photoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, PHOTO_DIR),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(file.originalname).slice(0, 8)}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, cb) => {
    if (PHOTO_TYPES.has(file.mimetype)) return cb(null, true);
    cb(new Error("Only photos (JPG, PNG, WebP, HEIC) can be uploaded here."));
  },
});

/* ─── Input shapes ─────────────────────────────────────────────────────── */

const iso = z.string().refine(s => !Number.isNaN(Date.parse(s)), "Not a valid date and time.");
const leadSchema = z.object({
  title: z.string().trim().min(3, "Give the lead a title.").max(200),
  details: z.string().max(5000).default(""),
  domain: z.enum(DOMAINS).default("Other"),
  venue: z.string().trim().max(200).default(""),
  starts_at: iso,
  ends_at: iso.nullable().optional(),
  source: z.enum(LEAD_SOURCES).default("self"),
  source_note: z.string().max(300).default(""),
  contact_name: z.string().max(120).default(""),
  contact_phone: z.string().max(40).default(""),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
  series_id: z.string().max(80).nullable().optional(),
});
const personSchema = z.object({
  name: z.string().trim().max(120), designation: z.string().max(160).optional(), contact: z.string().max(120).optional(),
  linkedin: z.string().max(400).optional(), quote: z.string().max(1500).optional(),
});
const reportTextSchema = z.object({
  headline: z.string().max(300).default(""),
  body: z.string().max(60_000).default(""),
  people: z.array(personSchema).max(40).default([]),
  links: z.array(z.string().max(500)).max(30).default([]),
  version: z.number().int(),
});

/* ─── Helpers ──────────────────────────────────────────────────────────── */

function academicYear(d: Date): string {
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const start = m >= 5 ? y : y - 1; // the academic year starts in June
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** A Drive folder name safe on every platform. */
const folderName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);

export function registerContentDeskApi(app: express.Express, { asyncHandler, sendError }: Helpers): void {
  const fail = (res: express.Response, err: unknown) => {
    if (err instanceof DeskError || err instanceof ContentGoogleError) return sendError(res, err.status, err.message);
    if (err instanceof z.ZodError) return sendError(res, 400, err.issues[0]?.message ?? "Check the form.");
    throw err;
  };

  /** The signed-in person, if they are on the desk; otherwise sends 403. */
  function deskUser(res: express.Response): DeskUser | null {
    const u = res.locals.currentUser as { id: string; full_name?: string; role: string; team?: string | null } | undefined;
    if (!u) { sendError(res, 401, "Authentication required."); return null; }
    const onDesk = u.role === "super_admin" || u.team === "content";
    if (!onDesk) { sendError(res, 403, "The Content Desk is for the content team."); return null; }
    const manager = u.role === "super_admin" || (u.team === "content" && (u.role === "admin" || u.role === "sub_admin"));
    return { id: u.id, name: u.full_name ?? "", role: u.role, team: u.team ?? null, manager };
  }
  function managerOnly(res: express.Response): DeskUser | null {
    const u = deskUser(res);
    if (u && !u.manager) { sendError(res, 403, "Only the content lead or admin can do that."); return null; }
    return u;
  }
  /** A report the caller may see: their own, or any for a manager. */
  async function reportFor(res: express.Response, u: DeskUser, id: string): Promise<ReportRow | null> {
    const r = await getReport(id);
    if (!r) { sendError(res, 404, "Report not found."); return null; }
    if (!u.manager && r.author_id !== u.id) { sendError(res, 403, "That report belongs to someone else."); return null; }
    return r;
  }
  function step(res: express.Response, r: ReportRow, action: ReportAction): boolean {
    const t = transition(r.status, action);
    if (!t.ok) { sendError(res, 409, t.error); return false; }
    return true;
  }
  /** A held series stops its reports at the review door until all are in. */
  async function seriesHold(r: ReportRow): Promise<{ held: boolean; submitted: number; total: number }> {
    if (!r.series_id || !r.series_hold || r.series_released) return { held: false, submitted: 0, total: 0 };
    const c = seriesComplete(await listReports({ series_id: r.series_id }));
    return { held: !c.complete, submitted: c.submitted, total: c.total };
  }

  /* ─── Who am I ───────────────────────────────────────────────────────── */

  app.get(`${P}/me`, asyncHandler(async (_req, res) => {
    const u = deskUser(res); if (!u) return;
    const g = await contentGoogleStatus();
    res.json({
      user: u, domains: DOMAINS, report_hours: await reportHours(),
      google: { connected: g.connected, photos: !!(g.connected && g.folder), tracker: !!(g.connected && g.sheet) },
    });
  }));

  app.get(`${P}/people`, asyncHandler(async (_req, res) => {
    if (!deskUser(res)) return;
    res.json({ people: await listDeskPeople() });
  }));

  /* ─── Leads ──────────────────────────────────────────────────────────── */

  app.get(`${P}/leads`, asyncHandler(async (req, res) => {
    if (!deskUser(res)) return;
    const q = req.query as Record<string, string | undefined>;
    res.json({ leads: await listLeads({ from: q.from, to: q.to, status: q.status }) });
  }));

  app.post(`${P}/leads`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    try {
      const b = leadSchema.parse(req.body);
      // A reporter can bring a lead in, but only a manager sets its priority.
      const input: LeadInput = { ...b, ends_at: b.ends_at ?? null, series_id: b.series_id ?? null, priority: u.manager ? b.priority : 2 };
      if (input.ends_at && Date.parse(input.ends_at) < Date.parse(input.starts_at)) throw new DeskError("The end time is before the start.");
      const lead = await createLead(input, u.id);
      if (!u.manager) {
        await notifyManagers({
          kind: "lead_new", title: `New lead from ${u.name}: ${lead.title}`,
          body: `${fmtIst(lead.starts_at)}${lead.venue ? ` · ${lead.venue}` : ""}. Nobody is assigned yet.`,
          path: `/content/desk/leads?lead=${lead.id}`,
        }, u.id);
      }
      res.status(201).json({ lead });
    } catch (err) { fail(res, err); }
  }));

  app.get(`${P}/leads/:id`, asyncHandler(async (req, res) => {
    if (!deskUser(res)) return;
    const lead = await getLead(String(req.params.id));
    if (!lead) return sendError(res, 404, "Lead not found.");
    res.json({ lead, activity: await listActivity({ lead_id: lead.id }) });
  }));

  app.patch(`${P}/leads/:id`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const lead = await getLead(String(req.params.id));
    if (!lead) return sendError(res, 404, "Lead not found.");
    // The person who brought a lead in may fix it until someone is assigned.
    if (!u.manager && !(lead.created_by === u.id && lead.status === "new")) return sendError(res, 403, "Only the content lead or admin can change this lead.");
    try {
      const b = leadSchema.partial().extend({
        status: z.enum(["new", "planned", "covered", "dropped"]).optional(),
        drop_reason: z.string().max(300).optional(),
      }).parse(req.body);
      if (!u.manager) { delete b.priority; delete b.status; }
      const patch = { ...b, ...(b.priority !== undefined ? { priority: asPriority(b.priority) } : {}) };
      res.json({ lead: await updateLead(lead.id, patch as never, u.id) });
    } catch (err) { fail(res, err); }
  }));

  app.delete(`${P}/leads/:id`, asyncHandler(async (req, res) => {
    if (!managerOnly(res)) return;
    await deleteLead(String(req.params.id));
    res.json({ deleted: true });
  }));

  /* ─── Assignments & clashes ──────────────────────────────────────────── */

  /** What assigning `user_id` to `lead_id` would clash with — asked before saving. */
  app.get(`${P}/clashes`, asyncHandler(async (req, res) => {
    if (!managerOnly(res)) return;
    const q = req.query as Record<string, string | undefined>;
    const lead = q.lead_id ? await getLead(q.lead_id) : null;
    if (!lead || !q.user_id) return sendError(res, 400, "Choose a lead and a person.");
    const start = q.slot_start || lead.starts_at;
    const day = new Date(start).getTime();
    const existing = await bookingsFor(q.user_id, new Date(day - 36 * 3_600_000).toISOString(), new Date(day + 36 * 3_600_000).toISOString());
    res.json({
      clashes: findClashes({ lead_id: lead.id, title: lead.title, domain: lead.domain, starts_at: start, ends_at: q.slot_end || lead.ends_at }, existing),
    });
  }));

  app.post(`${P}/leads/:id/assignments`, asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    try {
      const b = z.object({
        user_id: z.string().min(1), role: z.enum(ASSIGNMENT_ROLES).default("reporter"),
        slot_start: iso.nullable().optional(), slot_end: iso.nullable().optional(), note: z.string().max(500).default(""),
      }).parse(req.body);
      const people = await listDeskPeople();
      const person = people.find(p => p.id === b.user_id);
      if (!person) throw new DeskError("Only active content-team members can be assigned.");
      const lead = await getLead(String(req.params.id));
      if (!lead) throw new DeskError("Lead not found.", 404);
      const out = await assign(lead.id, { user_id: b.user_id, role: b.role, slot_start: b.slot_start ?? null, slot_end: b.slot_end ?? null, note: b.note }, u.id);
      const slot = b.slot_start ? ` (your slot ${fmtIst(b.slot_start)}${b.slot_end ? `–${fmtIst(b.slot_end).split(", ").pop()}` : ""})` : "";
      await notify({
        user_id: person.id, email: person.email, kind: "assigned", mail: true,
        title: `You're covering: ${lead.title}`,
        body: `${fmtIst(lead.starts_at)}${lead.venue ? ` · ${lead.venue}` : ""}${slot}.\nRole: ${b.role}.${b.note ? `\nNote: ${b.note}` : ""}\nYour report is due ${fmtIst(out.due_at)}.`,
        path: `/content/desk/my-work?report=${out.report_id}`,
      });
      res.status(201).json({ ...out, lead: await getLead(lead.id) });
    } catch (err) { fail(res, err); }
  }));

  app.delete(`${P}/assignments/:id`, asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    const a = await getAssignment(String(req.params.id));
    if (!a) return sendError(res, 404, "Assignment not found.");
    if (a.report_status !== "draft") return sendError(res, 409, "Their report is already in — it can't be unassigned now.");
    await unassign(a.id, u.id);
    res.json({ lead: await getLead(a.lead_id) });
  }));

  /* ─── Series ─────────────────────────────────────────────────────────── */

  app.get(`${P}/series`, asyncHandler(async (_req, res) => {
    if (!deskUser(res)) return;
    const series = await listSeries();
    const out = [];
    for (const s of series) out.push({ ...s, ...seriesComplete(await listReports({ series_id: s.id })) });
    res.json({ series: out });
  }));

  app.post(`${P}/series`, asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    try {
      const b = z.object({
        name: z.string().trim().min(3).max(160), domain: z.enum(DOMAINS).default("Event"),
        starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        hold_reports: z.boolean().default(true),
      }).parse(req.body);
      res.status(201).json({ series: await createSeries({ ...b, starts_on: b.starts_on ?? null, ends_on: b.ends_on ?? null }, u.id) });
    } catch (err) { fail(res, err); }
  }));

  app.patch(`${P}/series/:id`, asyncHandler(async (req, res) => {
    if (!managerOnly(res)) return;
    try {
      const b = z.object({
        name: z.string().trim().min(3).max(160).optional(), domain: z.enum(DOMAINS).optional(),
        starts_on: z.string().nullable().optional(), ends_on: z.string().nullable().optional(),
        hold_reports: z.boolean().optional(), released: z.boolean().optional(),
      }).parse(req.body);
      await updateSeries(String(req.params.id), b);
      res.json({ ok: true });
    } catch (err) { fail(res, err); }
  }));

  /* ─── Reports ────────────────────────────────────────────────────────── */

  app.get(`${P}/reports`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const scope = String(req.query.scope ?? "mine");
    if (scope === "mine") {
      const all = await listReports({ author_id: u.id, since: new Date(Date.now() - 120 * 86_400_000).toISOString() });
      return res.json({ queue: workOrder(all), reports: all });
    }
    if (!u.manager) return sendError(res, 403, "Only the content lead or admin can see everyone's reports.");
    if (scope === "review") {
      const rows = await listReports({ statuses: ["submitted", "in_review", "draft", "changes_requested"] });
      // Group a held series: its submitted reports wait until the rest are in.
      const bySeries = new Map<string, ReturnType<typeof seriesComplete>>();
      for (const r of rows) {
        if (r.series_id && r.series_hold && !r.series_released && !bySeries.has(r.series_id)) {
          bySeries.set(r.series_id, seriesComplete(await listReports({ series_id: r.series_id })));
        }
      }
      const ready = rows.filter(r => (r.status === "submitted" || r.status === "in_review")
        && !(r.series_id && bySeries.get(r.series_id) && !bySeries.get(r.series_id)!.complete));
      const waiting = rows.filter(r => (r.status === "submitted" || r.status === "in_review")
        && r.series_id && bySeries.get(r.series_id) && !bySeries.get(r.series_id)!.complete);
      const outstanding = rows.filter(r => r.status === "draft" || r.status === "changes_requested");
      return res.json({
        ready, waiting, outstanding,
        series: [...bySeries.entries()].map(([id, c]) => ({ id, name: rows.find(r => r.series_id === id)?.series_name, ...c })),
      });
    }
    if (scope === "photos") return res.json({ reports: await listReports({ statuses: ["approved"] }) });
    if (scope === "sent") return res.json({ reports: (await listReports({ statuses: ["sent"] })).sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at))).slice(0, 200) });
    return res.json({ reports: await listReports({ since: new Date(Date.now() - 120 * 86_400_000).toISOString() }) });
  }));

  app.get(`${P}/reports/:id`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const r = await reportFor(res, u, String(req.params.id)); if (!r) return;
    res.json({ report: r, photos: await listPhotos(r.id), activity: await listActivity({ report_id: r.id }), hold: await seriesHold(r) });
  }));

  app.put(`${P}/reports/:id`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const r = await reportFor(res, u, String(req.params.id)); if (!r) return;
    const mine = r.author_id === u.id;
    const authorCanEdit = mine && (r.status === "draft" || r.status === "changes_requested");
    const reviewerCanEdit = u.manager && ["submitted", "in_review", "approved"].includes(r.status);
    if (!authorCanEdit && !reviewerCanEdit && !(u.manager && mine)) {
      return sendError(res, 409, r.status === "sent" ? "This report is already in the tracker." : "This report is with the reviewer — you can't edit it now.");
    }
    try {
      const b = reportTextSchema.parse(req.body);
      res.json({ report: await saveReportText(r.id, { ...b, people: b.people.filter(p => p.name) }, b.version) });
    } catch (err) { fail(res, err); }
  }));

  app.post(`${P}/reports/:id/submit`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const r = await reportFor(res, u, String(req.params.id)); if (!r) return;
    if (r.author_id !== u.id) return sendError(res, 403, "Only the person who covered it submits the report.");
    if (!step(res, r, "submit")) return;
    if (r.body.trim().length < 40) return sendError(res, 400, "Write the report before submitting — it's nearly empty.");
    const now = new Date();
    const late = now.getTime() > new Date(r.due_at).getTime();
    const next = await setReportState(r.id, "submitted", {
      submitted_at: now, first_submitted_at: r.first_submitted_at ?? now, submitted_body: r.body,
    }, { actor_id: u.id, action: r.status === "changes_requested" ? "resubmitted" : "submitted", detail: { late } });
    const hold = await seriesHold(next);
    await notifyManagers({
      kind: "submitted",
      title: `${r.status === "changes_requested" ? "Resubmitted" : "Report in"}: ${r.lead_title} — ${r.author_name}`,
      body: hold.held
        ? `Part of “${r.series_name}”: ${hold.submitted} of ${hold.total} reports are in. It waits for the rest before review.`
        : `${late ? "Submitted late. " : ""}Ready for review.`,
      path: `/content/desk/review?report=${r.id}`,
    }, u.id);
    res.json({ report: next, hold });
  }));

  app.post(`${P}/reports/:id/review`, asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    if (r.status === "in_review" && r.reviewer_id === u.id) return res.json({ report: r });
    if (!step(res, r, "start_review")) return;
    res.json({ report: await setReportState(r.id, "in_review", { reviewer_id: u.id }, { actor_id: u.id, action: "review_started" }) });
  }));

  app.post(`${P}/reports/:id/approve`, asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    if (!step(res, r, "approve")) return;
    const checklist = z.object({ facts: z.boolean(), website_ok: z.boolean(), linkedin: z.boolean(), sensitive_removed: z.boolean() })
      .partial().parse(req.body?.checklist ?? {});
    const missing = checklistMissing(checklist);
    if (missing.length) return sendError(res, 400, `Tick every check before approving: ${missing.join("; ")}.`);
    const hold = await seriesHold(r);
    if (hold.held) return sendError(res, 409, `“${r.series_name}” holds its reports until all are in (${hold.submitted} of ${hold.total}). Release the series to review it now.`);
    const next = await setReportState(r.id, "approved", { checklist: JSON.stringify(checklist), approved_at: new Date(), reviewer_id: u.id },
      { actor_id: u.id, action: "approved", detail: { edited: (r.submitted_body ?? "") !== r.body } });
    await notify({
      user_id: r.author_id, email: await emailOf(r.author_id), kind: "approved",
      title: `Approved: ${r.lead_title}`,
      body: next.photo_count || next.no_photos
        ? `${u.name} approved your report. It goes to the tracker next.`
        : `${u.name} approved your report. Add the photos (from the people you met) so it can go to the tracker.`,
      path: `/content/desk/my-work?report=${r.id}`, mail: !next.photo_count && !next.no_photos,
    });
    res.json({ report: next });
  }));

  app.post(`${P}/reports/:id/send-back`, asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    if (!step(res, r, "send_back")) return;
    const note = String(req.body?.note ?? "").trim();
    if (note.length < 5) return sendError(res, 400, "Say what needs fixing — the reporter only sees your note.");
    const due = resubmitDueAt(new Date());
    const next = await setReportState(r.id, "changes_requested",
      { review_note: note.slice(0, 2000), due_at: due, reviewer_id: u.id, sent_back_count: r.sent_back_count + 1 },
      { actor_id: u.id, action: "sent_back", detail: { note: note.slice(0, 300) } });
    await notify({
      user_id: r.author_id, email: await emailOf(r.author_id), kind: "sent_back", mail: true,
      title: `Changes needed: ${r.lead_title}`,
      body: `${u.name}: ${note}\nPlease fix and resubmit by ${fmtIst(due)}.`,
      path: `/content/desk/my-work?report=${r.id}`,
    });
    res.json({ report: next });
  }));

  /* ─── Photos ─────────────────────────────────────────────────────────── */

  /** The report's own Drive folder: <root>/<YYYY-MM>/<date> <title> — <reporter>. */
  async function photoFolder(r: ReportRow): Promise<{ drive: Awaited<ReturnType<typeof contentDrive>>["drive"]; folderId: string }> {
    const { drive, rootId } = await contentDrive();
    if (r.photo_folder_id) return { drive, folderId: r.photo_folder_id };
    const day = istDay(r.starts_at);
    const month = await drive.ensureFolder(day.slice(0, 7), rootId);
    const folderId = await drive.ensureFolder(folderName(`${day} ${r.lead_title} — ${r.author_name}`), month);
    await setPhotoFolder(r.id, folderId, driveFolderLink(folderId));
    return { drive, folderId };
  }

  app.post(`${P}/reports/:id/photos`, (req, res, next) => {
    photoUpload.array("photos", 20)(req, res, err => {
      if (err) return sendError(res, 400, err instanceof Error ? err.message : "Upload failed.");
      next();
    });
  }, asyncHandler(async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const cleanup = () => files.forEach(f => fs.rm(f.path, { force: true }, () => undefined));
    try {
      const u = deskUser(res); if (!u) return;
      const r = await reportFor(res, u, String(req.params.id)); if (!r) return;
      if (r.status === "sent") return sendError(res, 409, "This report is already in the tracker.");
      if (!files.length) return sendError(res, 400, "Choose at least one photo.");
      const credit = String(req.body?.credit ?? "").slice(0, 200);
      const { drive, folderId } = await photoFolder(r);
      for (const f of files) {
        const name = folderName(f.originalname) || "photo.jpg";
        const meta = await drive.uploadBinaryFile(name, folderId, f.path, f.mimetype);
        await addPhoto({ report_id: r.id, drive_file_id: meta.id, name, mime: f.mimetype, size: f.size, credit, uploaded_by: u.id });
      }
      res.status(201).json({ photos: await listPhotos(r.id), report: await getReport(r.id) });
    } catch (err) { fail(res, err); } finally { cleanup(); }
  }));

  app.get(`${P}/photos/:id/raw`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const p = await getPhoto(String(req.params.id));
    if (!p) return sendError(res, 404, "Photo not found.");
    if (!u.manager && p.author_id !== u.id) return sendError(res, 403, "That photo belongs to someone else's report.");
    try {
      const { drive } = await contentDrive();
      const upstream = await drive.openStream(p.drive_file_id);
      res.status(upstream.status);
      res.setHeader("Content-Type", p.mime || "image/jpeg");
      res.setHeader("Cache-Control", "private, max-age=3600");
      const len = upstream.headers.get("content-length");
      if (len) res.setHeader("Content-Length", len);
      if (!upstream.body) return res.end();
      Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
    } catch (err) { fail(res, err); }
  }));

  app.delete(`${P}/photos/:id`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const p = await getPhoto(String(req.params.id));
    if (!p) return sendError(res, 404, "Photo not found.");
    if (!u.manager && p.author_id !== u.id) return sendError(res, 403, "That photo belongs to someone else's report.");
    await deletePhoto(p.id); // The file stays in Drive; Nerve just stops listing it.
    res.json({ photos: await listPhotos(p.report_id) });
  }));

  app.post(`${P}/reports/:id/no-photos`, asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    await setNoPhotos(r.id, req.body?.value !== false, u.id);
    res.json({ report: await getReport(r.id) });
  }));

  /* ─── Send to the tracker ────────────────────────────────────────────── */

  async function rowFor(r: ReportRow, sentAt: Date): Promise<string[]> {
    const lead = await getLead(r.lead_id);
    const reporters = [...new Set((lead?.assignments ?? []).map(a => a.user_name))];
    return trackerRow({
      starts_at: r.starts_at, title: r.lead_title, headline: r.headline, domain: r.domain, venue: r.venue,
      reporters: reporters.length ? reporters : [r.author_name], body: r.body, people: r.people, links: r.links,
      photo_folder_url: r.photo_folder_url, reviewer: r.reviewer_name, nerve_url: deskLink(`/content/desk/review?report=${r.id}`),
      sent_at: sentAt,
    });
  }

  app.get(`${P}/reports/:id/tracker-row`, asyncHandler(async (req, res) => {
    if (!managerOnly(res)) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    res.json({ row: await rowFor(r, new Date()) });
  }));

  app.post(`${P}/reports/:id/send`, asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    if (!step(res, r, "send")) return;
    if (!r.photo_count && !r.no_photos) return sendError(res, 409, "Add the photos first, or mark this report as needing none.");
    const manual = req.body?.manual === true;
    const sentAt = new Date();
    try {
      const range = manual ? "added by hand" : await appendTrackerRow(await rowFor(r, sentAt));
      /* Filed in the knowledge base too, so Browse, Ask AI and the newsletter
         know about it. A failure here must not undo the tracker row. */
      let entryId: string | null = null;
      try {
        const entry = await createEntry({
          title: (r.headline || r.lead_title).slice(0, 200), dept: r.venue || "Parul University", type: entryTypeFor(r.domain),
          body: r.body, priority: r.priority === 1 ? "High" : "Normal", entry_date: istDay(r.starts_at), created_by: r.author_id,
          tags: ["content-desk", r.domain.toLowerCase()], author_name: r.author_name, academic_year: academicYear(new Date(r.starts_at)),
          student_count: null, external_link: r.photo_folder_url ?? r.links[0] ?? "", collaborating_org: "",
        });
        entryId = entry.id;
      } catch (e) {
        console.error("[content-desk] knowledge-base entry failed:", e instanceof Error ? e.message : e);
      }
      const next = await setReportState(r.id, "sent", { sent_at: sentAt, sent_by: u.id, tracker_range: range, entry_id: entryId },
        { actor_id: u.id, action: "sent_to_tracker", detail: { range, manual } });
      await notify({
        user_id: r.author_id, kind: "sent", title: `In the tracker: ${r.lead_title}`,
        body: "Your report is with the article team now. Thank you!", path: `/content/desk/my-work?report=${r.id}`,
      });
      res.json({ report: next });
    } catch (err) { fail(res, err); }
  }));

  /* ─── Desk overview & accountability ─────────────────────────────────── */

  app.get(`${P}/summary`, asyncHandler(async (_req, res) => {
    const u = deskUser(res); if (!u) return;
    const now = new Date();
    const today = istDay(now);
    const leads = await listLeads({ from: new Date(now.getTime() - 2 * 86_400_000).toISOString(), to: new Date(now.getTime() + 8 * 86_400_000).toISOString() });
    const reports = await listReports({ since: new Date(now.getTime() - 60 * 86_400_000).toISOString() });
    const open = reports.filter(r => r.status === "draft" || r.status === "changes_requested");
    // Clashes in the coming week: one person, two domains on one day, or overlapping times.
    const clashes: Array<{ user_name: string; day: string; items: string[]; overlap: boolean }> = [];
    const byPersonDay = new Map<string, { name: string; day: string; items: { title: string; domain: string; starts_at: string; ends_at: string | null; lead_id: string }[] }>();
    for (const l of leads) {
      if (l.status === "dropped" || new Date(l.starts_at) < new Date(now.getTime() - 86_400_000)) continue;
      for (const a of l.assignments) {
        const s = a.slot_start ?? l.starts_at;
        const key = `${a.user_id}:${istDay(s)}`;
        const e = byPersonDay.get(key) ?? { name: a.user_name, day: istDay(s), items: [] };
        e.items.push({ title: l.title, domain: l.domain, starts_at: s, ends_at: a.slot_end ?? l.ends_at, lead_id: l.id });
        byPersonDay.set(key, e);
      }
    }
    for (const e of byPersonDay.values()) {
      if (e.items.length < 2) continue;
      const found = e.items.flatMap((it, i) => findClashes(it, e.items.slice(i + 1)));
      if (found.length) clashes.push({ user_name: e.name, day: e.day, items: e.items.map(i => `${i.title} (${i.domain})`), overlap: found.some(c => c.overlap) });
    }
    res.json({
      counts: {
        new_leads: leads.filter(l => l.status === "new" && new Date(l.starts_at) > new Date(now.getTime() - 86_400_000)).length,
        sessions_today: leads.filter(l => l.status !== "dropped" && istDay(l.starts_at) === today).length,
        due_24h: open.filter(r => new Date(r.due_at) >= now && new Date(r.due_at).getTime() < now.getTime() + 86_400_000).length,
        overdue: open.filter(r => new Date(r.due_at) < now).length,
        to_review: reports.filter(r => r.status === "submitted" || r.status === "in_review").length,
        approved: reports.filter(r => r.status === "approved").length,
        sent_7d: reports.filter(r => r.status === "sent" && r.sent_at && new Date(r.sent_at).getTime() > now.getTime() - 7 * 86_400_000).length,
      },
      today: leads.filter(l => l.status !== "dropped" && istDay(l.starts_at) === today),
      upcoming: leads.filter(l => l.status !== "dropped" && new Date(l.starts_at) > now).slice(0, 12),
      overdue: open.filter(r => new Date(r.due_at) < now).sort((a, b) => a.due_at.localeCompare(b.due_at)).slice(0, 20),
      clashes,
    });
  }));

  app.get(`${P}/stats`, asyncHandler(async (req, res) => {
    if (!managerOnly(res)) return;
    const days = Math.min(365, Math.max(7, Number(req.query.days) || 30));
    const now = new Date();
    const rows = await statRows(new Date(now.getTime() - days * 86_400_000).toISOString());
    const byUser = new Map<string, { name: string; rows: typeof rows }>();
    for (const r of rows) {
      const e = byUser.get(r.author_id) ?? { name: r.author_name, rows: [] };
      e.rows.push(r);
      byUser.set(r.author_id, e);
    }
    const people = [...byUser.entries()].map(([id, e]) => ({
      name: e.name,
      ...personStats(id, e.rows.map(r => ({ ...r, submitted_at: r.first_submitted_at ?? r.submitted_at })), now),
    })).sort((a, b) => (b.on_time_rate ?? -1) - (a.on_time_rate ?? -1));
    res.json({ days, people });
  }));

  /* ─── Notifications ──────────────────────────────────────────────────── */

  app.get(`${P}/notifications`, asyncHandler(async (_req, res) => {
    const u = deskUser(res); if (!u) return;
    res.json(await listNotifications(u.id));
  }));

  app.post(`${P}/notifications/read`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const ids = req.body?.ids === "all" ? "all" : (Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isFinite) : []);
    await markNotificationsRead(u.id, ids);
    res.json(await listNotifications(u.id));
  }));

  /* ─── Settings & the Google connection ───────────────────────────────── */

  const leadUrl = (token: string) => `${config.appBaseUrl.replace(/\/+$/, "")}/lead/${token}`;

  app.get(`${P}/settings`, asyncHandler(async (_req, res) => {
    if (!managerOnly(res)) return;
    res.json({ report_hours: await reportHours(), lead_link: leadUrl(await leadLinkToken()), google: await contentGoogleStatus() });
  }));

  app.put(`${P}/settings`, asyncHandler(async (req, res) => {
    if (!managerOnly(res)) return;
    const h = Number(req.body?.report_hours);
    if (!Number.isInteger(h) || h < 1 || h > 336) return sendError(res, 400, "Give the report deadline in whole hours (1–336).");
    await setReportHours(h);
    res.json({ report_hours: h });
  }));

  app.post(`${P}/settings/lead-link/rotate`, asyncHandler(async (_req, res) => {
    if (!managerOnly(res)) return;
    res.json({ lead_link: leadUrl(await leadLinkToken(true)) });
  }));

  const googleCall = (fn: (req: express.Request, u: DeskUser) => Promise<unknown>) => asyncHandler(async (req, res) => {
    const u = managerOnly(res); if (!u) return;
    try { await fn(req, u); res.json({ google: await contentGoogleStatus() }); } catch (err) { fail(res, err); }
  });
  app.get(`${P}/google/status`, asyncHandler(async (_req, res) => {
    if (!managerOnly(res)) return;
    res.json({ google: await contentGoogleStatus() });
  }));
  app.put(`${P}/google/client`, googleCall(req => saveContentGoogleClient(String(req.body?.client_id ?? ""), String(req.body?.client_secret ?? ""))));
  app.put(`${P}/google/expected`, googleCall(req => setContentExpectedAccount(String(req.body?.email ?? ""))));
  app.put(`${P}/google/folder`, googleCall(req => useContentPhotoFolder(String(req.body?.link ?? ""))));
  app.put(`${P}/google/sheet`, googleCall(req => useTrackerSheet(String(req.body?.link ?? ""), req.body?.tab ? String(req.body.tab) : null)));
  app.post(`${P}/google/disconnect`, googleCall(() => disconnectContentGoogle()));
  app.get(`${P}/google/connect`, asyncHandler(async (_req, res) => {
    const u = managerOnly(res); if (!u) return;
    try { res.json({ url: await contentGoogleAuthUrl(u.id) }); } catch (err) { fail(res, err); }
  }));
  /* Google sends the browser back here. A full-page redirect into Settings
     (no popup, no inline script — the live CSP forbids one). */
  app.get(`${P}/google/callback`, asyncHandler(async (req, res) => {
    const u = deskUser(res); if (!u) return;
    const back = (q: string) => res.redirect(`/content/desk/settings?${q}`);
    const q = req.query as Record<string, string | undefined>;
    if (q.error) return back(`google_error=${encodeURIComponent(q.error === "access_denied" ? "You cancelled the Google sign-in." : q.error)}`);
    if (!q.code || !q.state || !verifyContentGoogleState(q.state, u.id)) return back(`google_error=${encodeURIComponent("That sign-in link expired. Press Connect again.")}`);
    try {
      const { email } = await completeContentGoogleConnect(q.code, u.id);
      back(`google=${encodeURIComponent(email)}`);
    } catch (err) {
      back(`google_error=${encodeURIComponent(err instanceof Error ? err.message : "Google sign-in failed.")}`);
    }
  }));

  /* ─── Public lead form (no login) ────────────────────────────────────── */

  const publicLimiter = rateLimit({ windowMs: 15 * 60_000, max: 20, standardHeaders: true, legacyHeaders: false,
    message: { message: "Too many leads from here — please try again in a little while." } });
  const PUB = "/api/v1/public/content-leads/:token";
  const tokenOk = async (t: string) => t.length >= 20 && t === await leadLinkToken();

  app.get(PUB, publicLimiter, asyncHandler(async (req, res) => {
    if (!await tokenOk(String(req.params.token))) return sendError(res, 404, "This link is no longer active. Ask the content team for a new one.");
    res.json({ ok: true, domains: DOMAINS });
  }));

  app.post(PUB, publicLimiter, asyncHandler(async (req, res) => {
    if (!await tokenOk(String(req.params.token))) return sendError(res, 404, "This link is no longer active. Ask the content team for a new one.");
    if (String(req.body?.website ?? "")) return res.status(201).json({ ok: true }); // honeypot: pretend, keep nothing
    try {
      const b = z.object({
        title: z.string().trim().min(3, "Say what is happening.").max(200),
        details: z.string().max(3000).default(""),
        domain: z.enum(DOMAINS).default("Other"),
        venue: z.string().trim().max(200).default(""),
        starts_at: iso,
        ends_at: iso.nullable().optional(),
        contact_name: z.string().trim().min(2, "Tell us who you are.").max(120),
        contact_phone: z.string().trim().max(40).default(""),
        organisation: z.string().trim().max(160).default(""),
      }).parse(req.body);
      const lead = await createLead({
        title: b.title, details: b.details, domain: b.domain, venue: b.venue, starts_at: b.starts_at, ends_at: b.ends_at ?? null,
        source: "public_link", source_note: b.organisation, contact_name: b.contact_name, contact_phone: b.contact_phone,
        priority: 2, series_id: null,
      }, null);
      await notifyManagers({
        kind: "lead_new", title: `New lead via the link: ${lead.title}`,
        body: `From ${b.contact_name}${b.organisation ? ` (${b.organisation})` : ""}. ${fmtIst(lead.starts_at)}${lead.venue ? ` · ${lead.venue}` : ""}.`,
        path: `/content/desk/leads?lead=${lead.id}`, mail: true,
      });
      res.status(201).json({ ok: true });
    } catch (err) { fail(res, err); }
  }));
}
