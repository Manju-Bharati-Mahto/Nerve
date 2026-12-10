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
  getLead, getPhoto, getReport, leadLinkToken, leadPermissions, setLeadPermissions, listActivity, listDeskPeople, listLeads, listNotifications,
  listPhotos, listReports, listSeries, markNotificationsRead, reportHours, resubmitDueAt, saveReportText,
  setNoPhotos, setPhotoFolder, setReportHours, setReportState, statRows, unassign, updateLead, updateSeries,
  saveReportFile, getReportFile, removeReportFile, memberRolesOf, listMemberRoles, setMemberRoles, listHolders,
  listContentAdmins, listBlogs, getBlog, createBlog, updateBlog, setBlogState, deleteBlog,
  logActivity, userNames, listBoardComments, getBoardComment, addBoardComment, setBoardCommentResolved, deleteBoardComment,
  type Blog, type DeskPerson, type LeadInput, type ReportRow,
} from "./db.js";
import {
  appendTrackerRow, completeContentGoogleConnect, ContentGoogleError, contentDrive, contentGoogleAuthUrl,
  contentGoogleStatus, disconnectContentGoogle, saveContentGoogleClient, setContentExpectedAccount,
  useContentPhotoFolder, useTrackerSheet, verifyContentGoogleState, readSheetGrid,
} from "./google.js";
import { acknowledgeLead, contactLater, emailLeadLink, tellContactNow } from "./contact.js";
import { ragQueue, ragState } from "./rag.js";
import { deskLink, emailOf, fmtIst, notify, notifyManagers } from "./notify.js";
import {
  ASSIGNMENT_ROLES, DOMAINS, LEAD_SOURCES, asPriority, checklistMissing, entryTypeFor, findClashes, istDay,
  personStats, seriesComplete, trackerRow, transition, workOrder, type ReportAction,
  DESK_PERMISSIONS, LEAD_DEFAULT_PERMISSIONS, deskRoleOf, permissionsFor,
  type DeskPermission, type DeskPermissions, type DeskRole,
  blogTransition, isDocLink, type BlogAction, type BlogStatus,
  BOARD_COLUMNS, BOARD_STAGE_LABEL, buildBoard, stageCounts, type BoardRow,
  canSeeBlog, buildHistory, type HistoryIn,
} from "./rules.js";
import { driveFolderLink } from "../outreach-video/drive-connection.js";
import { parseTab, workbookGrid, driveFileOf, type GridRow, type TabParse } from "./archive-rules.js";
import {
  listDocs, getDoc, docContent, retryDoc, docCounts, captureDocuments, wakeCaptures, createImport, getImport, listImports, importFile,
  commitImport, undoImport, queueAllArchiveCopies, listArchive, getArchive, type StoredDoc,
} from "./store.js";

interface Helpers {
  asyncHandler: (fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => void;
  sendError: (res: express.Response, status: number, message: string) => void;
}

interface DeskUser {
  id: string; name: string; role: string; team: string | null;
  desk_role: DeskRole;
  /** Content Admin or Team Lead: may read everyone's reports. What they may *do* is in `can`. */
  manager: boolean;
  can: DeskPermissions;
  /** The blog pipeline: the Content Admin writes; reviewers and publishers are named in Desk settings. */
  blogs: { write: boolean; review: boolean; publish: boolean };
}

const NOT_ALLOWED: Record<DeskPermission, string> = {
  board: "Only the Content Admin can see the desk overview.",
  assign: "Only the Content Admin can plan leads and assign people.",
  review: "Only the Content Admin can review reports.",
  approve: "Only the Content Admin can approve reports.",
  tracker: "Only the Content Admin can send reports to the tracker.",
  settings: "Only the Content Admin can change desk settings.",
};

const P = "/api/content-desk";
const PHOTO_DIR = path.join(os.tmpdir(), "nerve-content-desk-photos");
fs.mkdirSync(PHOTO_DIR, { recursive: true });
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/gif"]);

/* The reporter's PDF goes to the database, never to disk under uploads/
   (served publicly). Memory storage, so the bytes never touch a shared path. */
const REPORT_FILE_MAX = 15 * 1024 * 1024;
const reportFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: REPORT_FILE_MAX, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === "application/pdf" || /\.pdf$/i.test(file.originalname)) return cb(null, true);
    cb(new Error("Upload the report as a PDF, or paste a Google Doc link instead."));
  },
});

const ARCHIVE_FILE_MAX = 20 * 1024 * 1024;
const archiveUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: ARCHIVE_FILE_MAX, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (/\.(xlsx|xls|ods|csv)$/i.test(file.originalname)) return cb(null, true);
    cb(new Error("Upload the tracker as an Excel file (.xlsx) — in Google Sheets: File → Download → Microsoft Excel."));
  },
});

/** A file name that is safe in a Content-Disposition header. */
const dispositionName = (name: string, fallback: string) => {
  const n = (name || fallback).replace(/[\r\n"]/g, "").slice(0, 150);
  return `inline; filename="${n.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(n)}`;
};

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
/** An email address, or nothing. */
const optionalEmail = z.string().trim().toLowerCase().max(200).refine(v => !v || z.string().email().safeParse(v).success, "That email address doesn't look right.");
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
  contact_email: optionalEmail.default(""),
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
  doc_url: z.string().trim().max(1000).default("")
    .refine(s => !s || isDocLink(s), "Paste the full link to the document, starting with https://."),
  version: z.number().int(),
});
const docLink = z.string().trim().max(1000).refine(s => !s || isDocLink(s), "Paste the full link, starting with https://.");
const blogCreateSchema = z.object({
  report_id: z.string().min(1).max(80),
  title: z.string().trim().min(3, "Give the blog a working title.").max(300),
  doc_url: docLink.default(""),
  reviewer_id: z.string().max(80).nullable().optional(),
});
const blogPatchSchema = z.object({
  title: z.string().trim().min(3, "Give the blog a working title.").max(300).optional(),
  doc_url: docLink.optional(),
  reviewer_id: z.string().max(80).nullable().optional(),
  live_url: docLink.optional(),
  medium_url: docLink.optional(),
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
  async function deskUser(res: express.Response): Promise<DeskUser | null> {
    const u = res.locals.currentUser as { id: string; full_name?: string; role: string; team?: string | null } | undefined;
    if (!u) { sendError(res, 401, "Authentication required."); return null; }
    const deskRole = deskRoleOf(u.role, u.team);
    if (!deskRole) { sendError(res, 403, "The Content Desk is for the content team."); return null; }
    const can = permissionsFor(deskRole, deskRole === "team_lead" ? await leadPermissions() : LEAD_DEFAULT_PERMISSIONS);
    const admin = deskRole === "content_admin";
    const jobs = admin ? { blog_reviewer: true, publisher: true } : await memberRolesOf(u.id);
    return {
      id: u.id, name: u.full_name ?? "", role: u.role, team: u.team ?? null, desk_role: deskRole, manager: deskRole !== "member", can,
      blogs: { write: admin, review: jobs.blog_reviewer, publish: jobs.publisher },
    };
  }
  /** The signed-in person if they hold `permission`; otherwise sends 403. */
  async function need(res: express.Response, permission: DeskPermission): Promise<DeskUser | null> {
    const u = await deskUser(res);
    if (u && !u.can[permission]) { sendError(res, 403, NOT_ALLOWED[permission]); return null; }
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
    const u = await deskUser(res); if (!u) return;
    const g = await contentGoogleStatus();
    res.json({
      user: u, domains: DOMAINS, report_hours: await reportHours(),
      google: { connected: g.connected, photos: !!(g.connected && g.folder), tracker: !!(g.connected && g.sheet) },
    });
  }));

  app.get(`${P}/people`, asyncHandler(async (_req, res) => {
    if (!await deskUser(res)) return;
    res.json({ people: await listDeskPeople() });
  }));

  /* ─── Leads ──────────────────────────────────────────────────────────── */

  app.get(`${P}/leads`, asyncHandler(async (req, res) => {
    if (!await deskUser(res)) return;
    const q = req.query as Record<string, string | undefined>;
    res.json({ leads: await listLeads({ from: q.from, to: q.to, status: q.status }) });
  }));

  app.post(`${P}/leads`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    try {
      const b = leadSchema.parse(req.body);
      // A reporter can bring a lead in, but only a manager sets its priority.
      const input: LeadInput = { ...b, ends_at: b.ends_at ?? null, series_id: b.series_id ?? null, priority: u.can.assign ? b.priority : 2 };
      if (input.ends_at && Date.parse(input.ends_at) < Date.parse(input.starts_at)) throw new DeskError("The end time is before the start.");
      const lead = await createLead(input, u.id);
      if (!u.can.assign) {
        await notifyManagers({
          kind: "lead_new", title: `New lead from ${u.name}: ${lead.title}`,
          body: `${fmtIst(lead.starts_at)}${lead.venue ? ` · ${lead.venue}` : ""}. Nobody is assigned yet.`,
          path: `/content/desk/leads?lead=${lead.id}`,
        }, u.id, "assign");
      }
      res.status(201).json({ lead });
    } catch (err) { fail(res, err); }
  }));

  app.get(`${P}/leads/:id`, asyncHandler(async (req, res) => {
    if (!await deskUser(res)) return;
    const lead = await getLead(String(req.params.id));
    if (!lead) return sendError(res, 404, "Lead not found.");
    res.json({ lead, activity: await listActivity({ lead_id: lead.id }) });
  }));

  app.patch(`${P}/leads/:id`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const lead = await getLead(String(req.params.id));
    if (!lead) return sendError(res, 404, "Lead not found.");
    // The person who brought a lead in may fix it until someone is assigned.
    if (!u.can.assign && !(lead.created_by === u.id && lead.status === "new")) return sendError(res, 403, "Only the person who added this lead, or whoever plans the desk, can change it.");
    try {
      const b = leadSchema.partial().extend({
        status: z.enum(["new", "planned", "covered", "dropped"]).optional(),
        drop_reason: z.string().max(300).optional(),
      }).parse(req.body);
      if (!u.can.assign) { delete b.priority; delete b.status; }
      const patch = { ...b, ...(b.priority !== undefined ? { priority: asPriority(b.priority) } : {}) };
      await updateLead(lead.id, patch as never, u.id);
      await contactLater(lead.id); // a new time or place is news to the person who sent it in
      res.json({ lead: await getLead(lead.id) });
    } catch (err) { fail(res, err); }
  }));

  app.delete(`${P}/leads/:id`, asyncHandler(async (req, res) => {
    if (!await need(res, "assign")) return;
    await deleteLead(String(req.params.id));
    res.json({ deleted: true });
  }));

  /* ─── The lead form: sending it, and telling the contact who is coming ─── */

  app.get(`${P}/lead-link`, asyncHandler(async (_req, res) => {
    if (!await need(res, "assign")) return;
    res.json({ lead_link: leadUrl(await leadLinkToken()) });
  }));

  const inviteLimiter = rateLimit({
    windowMs: 60 * 60_000, max: 20, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (_req, res) => (res.locals.currentUser as { id?: string } | undefined)?.id ?? "nobody",
    message: { message: "That's a lot of invitations in an hour — please try again later." },
  });
  app.post(`${P}/lead-link/email`, inviteLimiter, asyncHandler(async (req, res) => {
    const u = await need(res, "assign"); if (!u) return;
    try {
      const b = z.object({
        emails: z.array(z.string().trim().toLowerCase().email("One of those email addresses doesn't look right.")).min(1, "Add an email address.").max(20, "Up to 20 addresses at a time."),
        note: z.string().max(1500).default(""),
      }).parse(req.body);
      const from = await emailOf(u.id);
      const out = await emailLeadLink([...new Set(b.emails)], b.note, leadUrl(await leadLinkToken()), { name: u.name || "The Content Team", email: from ?? "" });
      await logActivity({ actor_id: u.id, action: "lead_link_sent", detail: { to: out.sent, failed: out.failed } });
      if (!out.sent.length) return sendError(res, 502, "The mail server didn't accept the email. Copy the link and send it as a message instead.");
      res.json(out);
    } catch (err) { fail(res, err); }
  }));

  app.post(`${P}/leads/:id/tell-contact`, asyncHandler(async (req, res) => {
    const u = await need(res, "assign"); if (!u) return;
    try { res.json({ lead: await tellContactNow(String(req.params.id), u.id) }); } catch (err) { fail(res, err); }
  }));

  /* ─── Assignments & clashes ──────────────────────────────────────────── */

  /** What assigning `user_id` to `lead_id` would clash with — asked before saving. */
  app.get(`${P}/clashes`, asyncHandler(async (req, res) => {
    if (!await need(res, "assign")) return;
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
    const u = await need(res, "assign"); if (!u) return;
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
      await contactLater(lead.id);
      res.status(201).json({ ...out, lead: await getLead(lead.id) });
    } catch (err) { fail(res, err); }
  }));

  app.delete(`${P}/assignments/:id`, asyncHandler(async (req, res) => {
    const u = await need(res, "assign"); if (!u) return;
    const a = await getAssignment(String(req.params.id));
    if (!a) return sendError(res, 404, "Assignment not found.");
    if (a.report_status !== "draft") return sendError(res, 409, "Their report is already in — it can't be unassigned now.");
    await unassign(a.id, u.id);
    await contactLater(a.lead_id);
    res.json({ lead: await getLead(a.lead_id) });
  }));

  /* ─── Series ─────────────────────────────────────────────────────────── */

  app.get(`${P}/series`, asyncHandler(async (_req, res) => {
    if (!await deskUser(res)) return;
    const series = await listSeries();
    const out = [];
    for (const s of series) out.push({ ...s, ...seriesComplete(await listReports({ series_id: s.id })) });
    res.json({ series: out });
  }));

  app.post(`${P}/series`, asyncHandler(async (req, res) => {
    const u = await need(res, "assign"); if (!u) return;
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
    const u = await deskUser(res); if (!u) return;
    try {
      const b = z.object({
        name: z.string().trim().min(3).max(160).optional(), domain: z.enum(DOMAINS).optional(),
        starts_on: z.string().nullable().optional(), ends_on: z.string().nullable().optional(),
        hold_reports: z.boolean().optional(), released: z.boolean().optional(),
      }).parse(req.body);
      // "Review now anyway" is a reviewing call; everything else is planning.
      const onlyRelease = Object.keys(b).every(k => k === "released");
      const permission: DeskPermission = onlyRelease ? "review" : "assign";
      if (!u.can[permission]) return sendError(res, 403, NOT_ALLOWED[permission]);
      await updateSeries(String(req.params.id), b);
      res.json({ ok: true });
    } catch (err) { fail(res, err); }
  }));

  /* ─── Reports ────────────────────────────────────────────────────────── */

  app.get(`${P}/reports`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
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
    const u = await deskUser(res); if (!u) return;
    /* A blog reviewer reads the report behind a blog they review. The
       publisher never does: they get only the finished blog. */
    const r = u.blogs.review && !u.manager && await reviewsBlogOf(u.id, String(req.params.id))
      ? await getReport(String(req.params.id))
      : await reportFor(res, u, String(req.params.id));
    if (!r) { if (!res.headersSent) sendError(res, 404, "Report not found."); return; }
    res.json({ report: r, photos: await listPhotos(r.id), activity: await listActivity({ report_id: r.id }), hold: await seriesHold(r) });
  }));

  app.put(`${P}/reports/:id`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const r = await reportFor(res, u, String(req.params.id)); if (!r) return;
    if (!canEditReport(u, r)) {
      return sendError(res, 409, r.status === "sent" ? "This report is already in the tracker." : "This report is with the reviewer — you can't edit it now.");
    }
    try {
      const b = reportTextSchema.parse(req.body);
      res.json({ report: await saveReportText(r.id, { ...b, people: b.people.filter(p => p.name) }, b.version) });
    } catch (err) { fail(res, err); }
  }));

  /** Whether this person reviews a blog written from the report. */
  async function reviewsBlogOf(userId: string, reportId: string): Promise<boolean> {
    return (await listBlogs({ report_id: reportId })).some(b => b.reviewer_id === userId);
  }

  /** Author while it's theirs to edit; a reviewer while it's with review. */
  function canEditReport(u: DeskUser, r: ReportRow): boolean {
    const mine = r.author_id === u.id;
    if (mine && (r.status === "draft" || r.status === "changes_requested")) return true;
    if (u.can.review && ["submitted", "in_review", "approved"].includes(r.status)) return true;
    return u.can.review && mine && r.status !== "sent";
  }

  app.post(`${P}/reports/:id/file`, (req, res, next) => {
    reportFileUpload.single("file")(req, res, err => {
      if (err) {
        const tooBig = (err as { code?: string }).code === "LIMIT_FILE_SIZE";
        return sendError(res, 400, tooBig ? "That PDF is over 15 MB. Compress it, or share it as a Google Drive link." : err instanceof Error ? err.message : "Upload failed.");
      }
      next();
    });
  }, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const r = await reportFor(res, u, String(req.params.id)); if (!r) return;
    if (!canEditReport(u, r)) return sendError(res, 409, "This report is with the reviewer — you can't change its file now.");
    const f = req.file;
    if (!f) return sendError(res, 400, "Choose the PDF to upload.");
    // Trust the bytes, not the browser's label.
    if (f.buffer.subarray(0, 5).toString("latin1") !== "%PDF-") return sendError(res, 400, "That file isn't a PDF. Export the report as PDF, or paste the Google Doc link.");
    const name = folderName(f.originalname).replace(/(\.pdf)?$/i, ".pdf") || "report.pdf";
    await saveReportFile(r.id, { name, data: f.buffer }, u.id);
    res.status(201).json({ report: await getReport(r.id) });
  }));

  app.get(`${P}/reports/:id/file`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    if (!u.manager && r.author_id !== u.id && !(u.blogs.review && await reviewsBlogOf(u.id, r.id))) return sendError(res, 403, "That report belongs to someone else.");
    const f = await getReportFile(r.id);
    if (!f) return sendError(res, 404, "No PDF is attached to this report.");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${f.name.replace(/[^\w .()-]+/g, "_")}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.end(f.data);
  }));

  app.delete(`${P}/reports/:id/file`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const r = await reportFor(res, u, String(req.params.id)); if (!r) return;
    if (!canEditReport(u, r)) return sendError(res, 409, "This report is with the reviewer — you can't change its file now.");
    await removeReportFile(r.id);
    res.json({ report: await getReport(r.id) });
  }));

  app.post(`${P}/reports/:id/submit`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const r = await reportFor(res, u, String(req.params.id)); if (!r) return;
    if (r.author_id !== u.id) return sendError(res, 403, "Only the person who covered it submits the report.");
    if (!step(res, r, "submit")) return;
    if (!r.doc_url && !r.file_name) return sendError(res, 400, "Attach the report before submitting: upload the PDF or paste the Google Doc link.");
    if (!r.headline.trim()) return sendError(res, 400, "Give the report a headline before submitting.");
    const now = new Date();
    const late = now.getTime() > new Date(r.due_at).getTime();
    const next = await setReportState(r.id, "submitted", {
      submitted_at: now, first_submitted_at: r.first_submitted_at ?? now, submitted_body: r.body,
    }, { actor_id: u.id, action: r.status === "changes_requested" ? "resubmitted" : "submitted", detail: { late } }, [
      // The raw report as handed in: the uploaded PDF, a copy of the doc, and the note.
      ...(r.file_name ? [{ kind: "raw_report" as const, label: "Raw report (PDF)", title: r.file_name, reportFile: true }] : []),
      ...(r.doc_url ? [{ kind: "raw_report" as const, label: "Raw report (doc)", title: r.headline, url: r.doc_url }] : []),
      ...(r.body.trim() ? [{ kind: "report_note" as const, title: r.headline, text: r.body }] : []),
    ]);
    const hold = await seriesHold(next);
    await notifyManagers({
      kind: "submitted",
      title: `${r.status === "changes_requested" ? "Resubmitted" : "Report in"}: ${r.lead_title} — ${r.author_name}`,
      body: hold.held
        ? `Part of “${r.series_name}”: ${hold.submitted} of ${hold.total} reports are in. It waits for the rest before review.`
        : `${late ? "Submitted late. " : ""}Ready for review.`,
      path: `/content/desk/review?report=${r.id}`,
    }, u.id, "review");
    res.json({ report: next, hold });
  }));

  app.post(`${P}/reports/:id/review`, asyncHandler(async (req, res) => {
    const u = await need(res, "review"); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    if (r.status === "in_review" && r.reviewer_id === u.id) return res.json({ report: r });
    if (!step(res, r, "start_review")) return;
    res.json({ report: await setReportState(r.id, "in_review", { reviewer_id: u.id }, { actor_id: u.id, action: "review_started" }) });
  }));

  app.post(`${P}/reports/:id/approve`, asyncHandler(async (req, res) => {
    const u = await need(res, "approve"); if (!u) return;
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
    // Approved reports land on the Content Admin's desk, to be written up as blogs.
    for (const a of await listContentAdmins()) {
      if (a.id === u.id) continue;
      await notify({
        user_id: a.id, email: a.email, kind: "ready_to_write", mail: true,
        title: `Ready to write: ${r.headline || r.lead_title}`,
        body: `${u.name} approved ${r.author_name}'s report. Write the blog from it and pick a reviewer.`,
        path: `/content/desk/blogs?report=${r.id}`,
      });
    }
    res.json({ report: next });
  }));

  app.post(`${P}/reports/:id/send-back`, asyncHandler(async (req, res) => {
    const u = await need(res, "review"); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    if (!step(res, r, "send_back")) return;
    const note = String(req.body?.note ?? "").trim();
    if (note.length < 5) return sendError(res, 400, "Say what needs fixing — the reporter only sees your note.");
    const due = resubmitDueAt(new Date());
    const next = await setReportState(r.id, "changes_requested",
      { review_note: note.slice(0, 2000), due_at: due, reviewer_id: u.id, sent_back_count: r.sent_back_count + 1 },
      { actor_id: u.id, action: "sent_back", detail: { note: note.slice(0, 300), due_at: due.toISOString() } });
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
      const u = await deskUser(res); if (!u) return;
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
    const u = await deskUser(res); if (!u) return;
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
    const u = await deskUser(res); if (!u) return;
    const p = await getPhoto(String(req.params.id));
    if (!p) return sendError(res, 404, "Photo not found.");
    if (!u.can.tracker && p.author_id !== u.id) return sendError(res, 403, "That photo belongs to someone else's report.");
    await deletePhoto(p.id); // The file stays in Drive; Nerve just stops listing it.
    res.json({ photos: await listPhotos(p.report_id) });
  }));

  app.post(`${P}/reports/:id/no-photos`, asyncHandler(async (req, res) => {
    const u = await need(res, "tracker"); if (!u) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    await setNoPhotos(r.id, req.body?.value !== false, u.id);
    res.json({ report: await getReport(r.id) });
  }));

  /* ─── Send to the tracker ────────────────────────────────────────────── */

  /** Where the report can be read: the reporter's doc, or Nerve's copy of their PDF. */
  const reportDocument = (r: ReportRow) => r.doc_url || (r.file_name ? deskLink(`${P}/reports/${r.id}/file`) : "");

  async function rowFor(r: ReportRow, sentAt: Date): Promise<string[]> {
    const lead = await getLead(r.lead_id);
    const reporters = [...new Set((lead?.assignments ?? []).map(a => a.user_name))];
    return trackerRow({
      starts_at: r.starts_at, title: r.lead_title, headline: r.headline, domain: r.domain, venue: r.venue,
      reporters: reporters.length ? reporters : [r.author_name], document: reportDocument(r), body: r.body, people: r.people, links: r.links,
      photo_folder_url: r.photo_folder_url, reviewer: r.reviewer_name, nerve_url: deskLink(`/content/desk/review?report=${r.id}`),
      sent_at: sentAt,
    });
  }

  app.get(`${P}/reports/:id/tracker-row`, asyncHandler(async (req, res) => {
    if (!await need(res, "tracker")) return;
    const r = await getReport(String(req.params.id));
    if (!r) return sendError(res, 404, "Report not found.");
    res.json({ row: await rowFor(r, new Date()) });
  }));

  app.post(`${P}/reports/:id/send`, asyncHandler(async (req, res) => {
    const u = await need(res, "tracker"); if (!u) return;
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
          body: [r.body.trim(), reportDocument(r) && `Report: ${reportDocument(r)}`].filter(Boolean).join("\n\n"), priority: r.priority === 1 ? "High" : "Normal", entry_date: istDay(r.starts_at), created_by: r.author_id,
          tags: ["content-desk", r.domain.toLowerCase()], author_name: r.author_name, academic_year: academicYear(new Date(r.starts_at)),
          student_count: null, external_link: r.doc_url || r.photo_folder_url || r.links[0] || "", collaborating_org: "",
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

  /* ─── Blogs ──────────────────────────────────────────────────────────────
     Approved report → Content Admin writes the blog (a doc) → blog reviewer
     → publisher, who attaches the live link. */

  const blogPath = (b: { id: string }) => `/content/desk/blogs?blog=${b.id}`;
  const isAdmin = (u: DeskUser) => u.desk_role === "content_admin";

  async function blogFor(res: express.Response, id: string): Promise<Blog | null> {
    const b = await getBlog(id);
    if (!b) { sendError(res, 404, "Blog not found."); return null; }
    return b;
  }
  function blogStep(res: express.Response, b: Blog, action: BlogAction): BlogStatus | null {
    const t = blogTransition(b.status, action);
    if (!t.ok) { sendError(res, 409, t.error); return null; }
    return t.to;
  }
  /** The blog reviewers, and the Content Admins, who can always review. */
  async function reviewerIds(): Promise<Set<string>> {
    return new Set([...(await listHolders("blog_reviewer")), ...(await listContentAdmins())].map(p => p.id));
  }
  /** Who a reviewed blog goes to: the publishers, or the Content Admins if nobody holds the job. */
  async function publishers(): Promise<DeskPerson[]> {
    const p = await listHolders("publisher");
    return p.length ? p : listContentAdmins();
  }

  app.get(`${P}/blogs`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const reportId = typeof req.query.report_id === "string" ? req.query.report_id : undefined;
    if (reportId) {
      // The reporter follows the blogs written from their own report.
      const r = await getReport(reportId);
      if (!r) return sendError(res, 404, "Report not found.");
      const all = await listBlogs({ report_id: reportId });
      return res.json({ blogs: r.author_id === u.id ? all : all.filter(b => canSeeBlog(u, b)), ready: [], reviewers: [] });
    }
    const blogs = (await listBlogs()).filter(b => canSeeBlog(u, b));
    // Approved reports with no blog yet: the Content Admin's "Ready to write".
    const ready = u.blogs.write
      ? (await listReports({ statuses: ["approved", "sent"], since: new Date(Date.now() - 180 * 86_400_000).toISOString() }))
          .filter(r => !r.blog_count)
          .sort((a, b) => String(b.approved_at).localeCompare(String(a.approved_at)))
      : [];
    const reviewers = u.blogs.write ? await listHolders("blog_reviewer") : [];
    res.json({ blogs, ready, reviewers });
  }));

  app.get(`${P}/blogs/:id`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    if (!canSeeBlog(u, b)) return sendError(res, 403, b.status === "writing" || b.status === "in_review" || b.status === "changes_requested"
      ? "This blog isn't ready for publishing yet." : "That blog is with someone else.");
    // The copies kept at each hand-off. A publisher sees the final versions only.
    const docs = (await listDocs({ blog_id: b.id })).filter(d => docVisible(u, d, b));
    res.json({ blog: b, documents: docs, ask_ai: b.status === "published" ? await ragState(b.id) : null });
  }));

  app.post(`${P}/blogs`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.blogs.write) return sendError(res, 403, "Only the Content Admin writes blogs.");
    try {
      const b = blogCreateSchema.parse(req.body);
      const r = await getReport(b.report_id);
      if (!r) return sendError(res, 404, "Report not found.");
      if (r.status !== "approved" && r.status !== "sent") return sendError(res, 409, "Only an approved report can be written up as a blog.");
      if (b.reviewer_id && !(await reviewerIds()).has(b.reviewer_id)) return sendError(res, 400, "Pick a blog reviewer from the list.");
      res.status(201).json({ blog: await createBlog({ report_id: r.id, title: b.title, doc_url: b.doc_url, reviewer_id: b.reviewer_id ?? null }, u.id) });
    } catch (err) { fail(res, err); }
  }));

  app.patch(`${P}/blogs/:id`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    try {
      const p = blogPatchSchema.parse(req.body);
      const writing = p.title !== undefined || p.doc_url !== undefined || p.reviewer_id !== undefined;
      const links = p.live_url !== undefined || p.medium_url !== undefined;
      if (writing) {
        if (!u.blogs.write) return sendError(res, 403, "Only the Content Admin edits the blog.");
        if (b.status === "published") return sendError(res, 409, "This blog is already published.");
        if (p.reviewer_id && !(await reviewerIds()).has(p.reviewer_id)) return sendError(res, 400, "Pick a blog reviewer from the list.");
      }
      if (links) {
        if (!u.blogs.publish) return sendError(res, 403, "Only the publisher sets the live link.");
        if (b.status !== "published") return sendError(res, 409, "Publish the blog to add its live link.");
        if (p.live_url !== undefined && !p.live_url) return sendError(res, 400, "A published blog needs its live link.");
      }
      const { version, ...patch } = p;
      const next = await updateBlog(b.id, patch, version);
      if (links) await ragQueue(b.id, req.headers.cookie).catch(e => console.error("[content-desk] Ask AI queue failed:", e));
      // A new reviewer on a blog already waiting for review needs to hear about it.
      if (p.reviewer_id && p.reviewer_id !== b.reviewer_id && b.status === "in_review") {
        await notify({
          user_id: p.reviewer_id, email: await emailOf(p.reviewer_id), kind: "blog_review", mail: true,
          title: `Blog to review: ${next.title}`, body: `${u.name} passed this blog to you for review.`, path: blogPath(next),
        });
      }
      res.json({ blog: next });
    } catch (err) { fail(res, err); }
  }));

  app.delete(`${P}/blogs/:id`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.blogs.write) return sendError(res, 403, "Only the Content Admin removes a blog.");
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    if (b.status === "published") return sendError(res, 409, "A published blog stays on record.");
    await deleteBlog(b.id);
    // The steps it went through stay in the topic's history; say what became of it.
    const r = await getReport(b.report_id);
    await logActivity({ lead_id: r?.lead_id ?? null, report_id: b.report_id, actor_id: u.id, action: "blog_removed", detail: { blog_id: b.id, title: b.title } });
    res.json({ ok: true });
  }));

  app.post(`${P}/blogs/:id/submit`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.blogs.write) return sendError(res, 403, "Only the Content Admin sends a blog for review.");
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    const to = blogStep(res, b, "submit"); if (!to) return;
    if (!b.doc_url) return sendError(res, 400, "Add the link to the blog's document first.");
    if (!b.reviewer_id) return sendError(res, 400, "Pick a blog reviewer first.");
    const next = await setBlogState(b.id, b.status, to, { submitted_at: new Date(), review_note: "" },
      { actor_id: u.id, action: b.status === "changes_requested" ? "blog_resubmitted" : "blog_submitted", detail: { reviewer_name: b.reviewer_name } },
      [{ kind: "blog_draft", title: b.title, url: b.doc_url }]);
    if (b.reviewer_id !== u.id) {
      await notify({
        user_id: b.reviewer_id, email: await emailOf(b.reviewer_id), kind: "blog_review", mail: true,
        title: `Blog to review: ${b.title}`,
        body: `${u.name} ${b.status === "changes_requested" ? "made the changes you asked for" : "wrote this from " + b.author_name + "'s report"}. Review it and pass it on to the publisher.`,
        path: blogPath(b),
      });
    }
    res.json({ blog: next });
  }));

  app.post(`${P}/blogs/:id/approve`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    if (b.reviewer_id !== u.id && !isAdmin(u)) return sendError(res, 403, `This blog is with ${b.reviewer_name ?? "another reviewer"}.`);
    const to = blogStep(res, b, "approve"); if (!to) return;
    const next = await setBlogState(b.id, b.status, to, { reviewed_at: new Date(), reviewer_id: b.reviewer_id ?? u.id },
      { actor_id: u.id, action: "blog_reviewed", detail: { by_admin: b.reviewer_id !== u.id } },
      b.doc_url ? [{ kind: "blog_reviewed", title: b.title, url: b.doc_url }] : []);
    for (const p of await publishers()) {
      if (p.id === u.id) continue;
      await notify({
        user_id: p.id, email: p.email, kind: "blog_publish", mail: true,
        title: `Ready to publish: ${b.title}`, body: `${u.name} reviewed this blog. Publish it and attach the live link.`, path: blogPath(b),
      });
    }
    if (b.writer_id && b.writer_id !== u.id) {
      await notify({ user_id: b.writer_id, kind: "blog_reviewed", title: `Reviewed: ${b.title}`, body: `${u.name} passed it to the publisher.`, path: blogPath(b) });
    }
    res.json({ blog: next });
  }));

  /* The Content Admin passes a finished blog straight to the publisher —
     when no review is needed, or in place of the reviewer. */
  app.post(`${P}/blogs/:id/pass`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!isAdmin(u)) return sendError(res, 403, "Only the Content Admin can pass a blog without review.");
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    const to = blogStep(res, b, "pass"); if (!to) return;
    if (!b.doc_url) return sendError(res, 400, "Add the link to the blog's document first.");
    const next = await setBlogState(b.id, b.status, to, { reviewed_at: new Date(), review_note: "" },
      { actor_id: u.id, action: "blog_passed", detail: { skipped_review: b.status !== "in_review" } },
      [{ kind: "blog_reviewed", title: b.title, url: b.doc_url }]);
    for (const p of await publishers()) {
      if (p.id === u.id) continue;
      await notify({
        user_id: p.id, email: p.email, kind: "blog_publish", mail: true,
        title: `Ready to publish: ${b.title}`, body: `${u.name} passed this blog for publishing. Publish it and attach the live link.`, path: blogPath(b),
      });
    }
    if (b.status === "in_review" && b.reviewer_id && b.reviewer_id !== u.id) {
      await notify({ user_id: b.reviewer_id, kind: "blog_reviewed", title: `No longer needs your review: ${b.title}`, body: `${u.name} passed it to the publisher.`, path: blogPath(b) });
    }
    res.json({ blog: next });
  }));

  app.post(`${P}/blogs/:id/send-back`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    // The reviewer returns it while reviewing; the publisher may return a reviewed blog.
    const allowed = isAdmin(u) || (b.status === "in_review" ? b.reviewer_id === u.id : u.blogs.publish);
    if (!allowed) return sendError(res, 403, b.status === "in_review" ? `This blog is with ${b.reviewer_name ?? "another reviewer"}.` : "Only the publisher can return a reviewed blog.");
    const to = blogStep(res, b, "send_back"); if (!to) return;
    const note = String(req.body?.note ?? "").trim();
    if (note.length < 5) return sendError(res, 400, "Say what needs changing — the writer only sees your note.");
    const next = await setBlogState(b.id, b.status, to, { review_note: note.slice(0, 2000) },
      { actor_id: u.id, action: "blog_sent_back", detail: { note: note.slice(0, 300), from: b.status === "reviewed" ? "publisher" : "reviewer" } });
    if (b.writer_id && b.writer_id !== u.id) {
      await notify({
        user_id: b.writer_id, email: await emailOf(b.writer_id), kind: "blog_sent_back", mail: true,
        title: `Changes needed on the blog: ${b.title}`, body: `${u.name}: ${note}`, path: blogPath(b),
      });
    }
    res.json({ blog: next });
  }));

  app.post(`${P}/blogs/:id/publish`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.blogs.publish) return sendError(res, 403, "Only the publisher marks a blog as published.");
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    const to = blogStep(res, b, "publish"); if (!to) return;
    try {
      const live = docLink.parse(String(req.body?.live_url ?? ""));
      const medium = docLink.parse(String(req.body?.medium_url ?? ""));
      if (!live) return sendError(res, 400, "Paste the live link of the published blog.");
      const next = await setBlogState(b.id, b.status, to, { published_at: new Date(), publisher_id: u.id, live_url: live, medium_url: medium },
        { actor_id: u.id, action: "blog_published", detail: { live_url: live } }, [
          ...(b.doc_url ? [{ kind: "blog_final" as const, title: b.title, url: b.doc_url }] : []),
          { kind: "other", title: b.title, label: "Live link", url: live },
          ...(medium ? [{ kind: "other" as const, title: b.title, label: "Medium", url: medium }] : []),
        ]);
      await ragQueue(b.id, req.headers.cookie).catch(e => console.error("[content-desk] Ask AI queue failed:", e));
      const r = await getReport(b.report_id);
      const admins = (await listContentAdmins()).map(a => a.id);
      const tell = new Set([b.writer_id, b.reviewer_id, r?.author_id, ...admins].filter((id): id is string => !!id && id !== u.id));
      for (const id of tell) {
        await notify({
          user_id: id, kind: "blog_published", title: `Live: ${b.title}`,
          body: `${u.name} published it.\n${live}`, path: id === r?.author_id && !isAdmin(u) ? `/content/desk/my-work?report=${b.report_id}` : blogPath(b),
        });
      }
      res.json({ blog: next });
    } catch (err) { fail(res, err); }
  }));

  /* Adds a published blog to Ask AI (again): after a failure, or when Nerve needs someone signed in to do it. */
  app.post(`${P}/blogs/:id/ask-ai`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.blogs.write && !u.blogs.publish) return sendError(res, 403, "Only the Content Admin or the publisher adds a blog to Ask AI.");
    const b = await blogFor(res, String(req.params.id)); if (!b) return;
    if (b.status !== "published") return sendError(res, 409, "A blog goes into Ask AI once it is published.");
    // Already there: fetch the doc again, as it is now.
    const refresh = (await ragState(b.id))?.status === "imported";
    await ragQueue(b.id, req.headers.cookie, { refresh, by: u.id });
    res.json({ ask_ai: await ragState(b.id) });
  }));

  /* ─── The live board ─────────────────────────────────────────────────────
     Every lead, report and blog as one row, with where it is and who it is
     waiting on. The Content Admin (and a Team Lead with Desk overview) can
     comment on any cell, like on the team's sheet. */

  async function boardRows(leads: Awaited<ReturnType<typeof listLeads>>, since: string): Promise<BoardRow[]> {
    const leadIds = new Set(leads.map(l => l.id));
    const reports = (await listReports(leads.length === 1 ? { lead_id: leads[0].id } : { since })).filter(r => leadIds.has(r.lead_id));
    const blogs = reports.length ? await listBlogs({ report_ids: reports.map(r => r.id) }) : [];
    return buildBoard(leads, reports, blogs, new Date());
  }
  async function boardWindow(days: number): Promise<BoardRow[]> {
    const now = Date.now();
    const since = new Date(now - days * 86_400_000).toISOString();
    const leads = await listLeads({ from: since, to: new Date(now + 90 * 86_400_000).toISOString() });
    return boardRows(leads, since);
  }
  /** Where a comment's notice should take the person it is for. */
  function rowPath(row: BoardRow): string {
    switch (row.stage) {
      case "reporting": return `/content/desk/my-work?report=${row.report_id}`;
      case "lead_review": return `/content/desk/review?report=${row.report_id}`;
      case "admin": return row.blog_id ? `/content/desk/blogs?blog=${row.blog_id}` : `/content/desk/blogs?report=${row.report_id}`;
      case "blog_review": case "publisher": case "live": return `/content/desk/blogs?blog=${row.blog_id}`;
      default: return `/content/desk/board?row=${encodeURIComponent(row.key)}`;
    }
  }

  app.get(`${P}/board`, asyncHandler(async (req, res) => {
    if (!await need(res, "board")) return;
    const days = [30, 60, 120, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 60;
    const rows = await boardWindow(days);
    res.json({
      days, rows, counts: stageCounts(rows), labels: BOARD_STAGE_LABEL,
      comments: await listBoardComments([...new Set(rows.map(r => r.lead_id))]),
      at: new Date().toISOString(),
    });
  }));

  const commentSchema = z.object({
    lead_id: z.string().min(1).max(80),
    row_key: z.string().min(1).max(120),
    column_key: z.enum([...BOARD_COLUMNS, "row"] as [string, ...string[]]).default("row"),
    body: z.string().trim().min(1, "Write the comment first.").max(2000),
    notify: z.boolean().default(true),
  });

  app.post(`${P}/board/comments`, asyncHandler(async (req, res) => {
    const u = await need(res, "board"); if (!u) return;
    try {
      const b = commentSchema.parse(req.body);
      const lead = await getLead(b.lead_id);
      if (!lead) return sendError(res, 404, "That lead no longer exists.");
      const row = (await boardRows([lead], "")).find(r => r.key === b.row_key);
      if (!row) return sendError(res, 404, "That row has moved — reload the board.");
      const comment = await addBoardComment({ lead_id: lead.id, row_key: row.key, column_key: b.column_key, body: b.body, author_id: u.id });
      // Like a comment on the sheet that tags someone: the person the work waits on hears about it.
      if (b.notify && row.owner_id && row.owner_id !== u.id) {
        await notify({
          user_id: row.owner_id, kind: "board_comment",
          title: `${u.name} commented on ${row.blog?.title ?? row.lead.title}`,
          body: b.body.slice(0, 500), path: rowPath(row),
        });
      }
      res.status(201).json({ comment });
    } catch (err) { fail(res, err); }
  }));

  app.patch(`${P}/board/comments/:id`, asyncHandler(async (req, res) => {
    const u = await need(res, "board"); if (!u) return;
    const c = await getBoardComment(Number(req.params.id));
    if (!c) return sendError(res, 404, "Comment not found.");
    res.json({ comment: await setBoardCommentResolved(c.id, req.body?.resolved !== false, u.id) });
  }));

  app.delete(`${P}/board/comments/:id`, asyncHandler(async (req, res) => {
    const u = await need(res, "board"); if (!u) return;
    const c = await getBoardComment(Number(req.params.id));
    if (!c) return sendError(res, 404, "Comment not found.");
    if (c.author_id !== u.id && u.desk_role !== "content_admin") return sendError(res, 403, "Only the person who wrote it, or the Content Admin, can delete a comment.");
    await deleteBoardComment(c.id);
    res.json({ ok: true });
  }));

  /* Everything that happened to a topic, and what followed each step. */
  app.get(`${P}/leads/:id/history`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.manager) return sendError(res, 403, "A topic's full history is for the Content Admin and Content Leads.");
    const lead = await getLead(String(req.params.id));
    if (!lead) return sendError(res, 404, "Lead not found.");
    const raw = await listActivity({ lead_id: lead.id });
    const names = await userNames([...new Set(raw.map(a => a.detail?.user_id).filter((x): x is string => typeof x === "string"))]);
    const activity = raw.map((a): HistoryIn => {
      const detail = { ...(a.detail ?? {}) };
      if (typeof detail.user_id === "string" && !detail.user_name) detail.user_name = names[detail.user_id] ?? null;
      return { id: `a${a.id}`, kind: "activity", at: a.at, action: a.action, actor_name: a.actor_name, detail, report_id: a.report_id };
    });
    const comments = (await listBoardComments([lead.id])).map((c): HistoryIn => ({
      id: `c${c.id}`, kind: "comment", at: c.created_at, action: "comment", actor_name: c.author_name,
      detail: { body: c.body, column_key: c.column_key, row_key: c.row_key, resolved: !!c.resolved_at }, report_id: c.row_key.startsWith("rep:") ? c.row_key.slice(4) : null,
    }));
    const blogs = (await Promise.all(lead.assignments.map(a => listBlogs({ report_id: a.report_id })))).flat();
    res.json({
      lead: { id: lead.id, title: lead.title, starts_at: lead.starts_at, domain: lead.domain, venue: lead.venue, status: lead.status },
      // Names for the pieces of work the steps belong to.
      reports: Object.fromEntries(lead.assignments.map(a => [a.report_id, a.user_name])),
      blogs: Object.fromEntries(blogs.map(b => [b.id, b.title])),
      events: buildHistory([...activity, ...comments], new Date()),
      // Every copy kept along the way; `activity_id` ties a copy to its step (event id "a<id>").
      documents: await listDocs({ lead_id: lead.id }),
    });
  }));

  /* ─── Copies kept in Nerve ────────────────────────────────────────────────
     The raw report, the blog drafts, the reviewed and the published blog,
     copied at each hand-off. Managers see every copy; a reporter sees their
     own report's; a reviewer the blogs they review; a publisher only the
     reviewed and published versions. */

  function docVisible(u: DeskUser, d: StoredDoc, blog: Blog | null): boolean {
    if (u.manager) return true;
    if (d.archive_id != null) return false;
    if (d.blog_id) {
      if (!blog || !canSeeBlog(u, blog)) return false;
      if (blog.reviewer_id === u.id) return true;
      return d.kind === "blog_reviewed" || d.kind === "blog_final" || d.kind === "other";
    }
    return false;
  }
  async function docFor(res: express.Response, u: DeskUser, id: number): Promise<StoredDoc | null> {
    const d = Number.isFinite(id) ? await getDoc(id) : null;
    if (!d) { sendError(res, 404, "That copy is not in Nerve."); return null; }
    let ok = docVisible(u, d, d.blog_id ? await getBlog(d.blog_id) : null);
    if (!ok && !d.blog_id && d.report_id) ok = (await getReport(d.report_id))?.author_id === u.id;
    if (!ok) { sendError(res, 403, "That copy belongs to someone else's work."); return null; }
    return d;
  }

  app.get(`${P}/documents/:id/:what(file|text)`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const d = await docFor(res, u, Number(req.params.id)); if (!d) return;
    const what = req.params.what === "text" ? "text" : "file";
    const c = await docContent(d.id, what);
    if (!c) return sendError(res, 404, d.status === "pending" ? "The copy is still being taken — try again in a minute." : "Nerve keeps no file for this one, only the link.");
    const ext = what === "text" ? ".txt" : c.mime === "application/pdf" ? ".pdf" : "";
    res.setHeader("Content-Type", c.mime);
    res.setHeader("Content-Disposition", dispositionName(`${c.title || "document"}${ext && !c.title.toLowerCase().endsWith(ext) ? ext : ""}`, "document"));
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(c.data);
  }));

  app.post(`${P}/documents/:id/retry`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.manager) return sendError(res, 403, "Only the Content Admin and Content Leads can retry a copy.");
    const d = await docFor(res, u, Number(req.params.id)); if (!d) return;
    await retryDoc(d.id);
    res.json({ document: await getDoc(d.id) });
  }));

  /* ─── Past work ───────────────────────────────────────────────────────────
     The old tracker sheet, imported as a record of the work done before the
     desk: upload the .xlsx (or read it straight from Google Sheets), check the
     preview, import. Importing the same sheet again updates what changed. */

  const archiveQuery = z.object({
    q: z.string().max(200).optional(), tab: z.string().max(200).optional(), writer: z.string().max(120).optional(),
    live: z.enum(["yes", "no"]).optional(), page: z.coerce.number().int().min(1).max(1000).default(1),
  });

  app.get(`${P}/archive`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.manager) return sendError(res, 403, "Past work is for the Content Admin and Content Leads.");
    try {
      const q = archiveQuery.parse(req.query);
      const per = 50;
      const list = await listArchive({ ...q, page: q.page, per });
      res.json({ ...list, page: q.page, per, copies: await docCounts("d.archive_id IS NOT NULL"), imports: await listImports(), can_import: u.can.settings });
    } catch (err) { fail(res, err); }
  }));

  app.get(`${P}/archive/:id(\\d+)`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.manager) return sendError(res, 403, "Past work is for the Content Admin and Content Leads.");
    const e = await getArchive(Number(req.params.id));
    if (!e) return sendError(res, 404, "That entry is not in Past work.");
    res.json({ entry: e, documents: await listDocs({ archive_id: e.id }) });
  }));

  /** What the preview shows of a tab: its columns, the counts and a few entries. */
  const tabPreview = (t: TabParse) => ({
    tab: t.tab, header_row: t.header_row, columns: t.columns, skipped: t.skipped,
    entries: t.entries.length,
    rows: t.entries.reduce((n, e) => n + e.rows, 0),
    links: t.entries.reduce((n, e) => n + e.cells.filter(c => c.url).length, 0),
    google_files: t.entries.reduce((n, e) => n + e.cells.filter(c => { const f = driveFileOf(c.url); return f && !f.folder; }).length, 0),
    sample: t.entries.slice(0, 6),
  });

  app.post(`${P}/archive/preview`, (req, res, next) => {
    if (!req.is("multipart/form-data")) return next();
    archiveUpload.single("file")(req, res, err => {
      if (err) {
        const tooBig = (err as { code?: string }).code === "LIMIT_FILE_SIZE";
        return sendError(res, 400, tooBig ? "That file is over 20 MB." : err instanceof Error ? err.message : "Upload failed.");
      }
      next();
    });
  }, asyncHandler(async (req, res) => {
    const u = await need(res, "settings"); if (!u) return;
    try {
      let grid: { title: string; tabs: { title: string; rows: GridRow[] }[] };
      let source: "file" | "google"; let sheetUrl: string | null = null;
      if (req.file) {
        source = "file";
        try { grid = workbookGrid(req.file.buffer, req.file.originalname); }
        catch { return sendError(res, 400, "Nerve could not read that file. Download the sheet again as Microsoft Excel (.xlsx) and upload that."); }
      } else {
        sheetUrl = String(req.body?.sheet_url ?? "").trim();
        if (!sheetUrl) return sendError(res, 400, "Choose the tracker file, or paste the sheet's link.");
        source = "google";
        grid = await readSheetGrid(sheetUrl);
      }
      const parsed = grid.tabs.map(t => parseTab(t.title.trim() || "Sheet", t.rows)).filter(t => t.entries.length);
      if (!parsed.length) return sendError(res, 400, "Nerve found no rows to import in that sheet.");
      const id = await createImport({
        source, name: req.file?.originalname ?? grid.title, sheet_url: sheetUrl,
        file: req.file?.buffer ?? null, mime: req.file?.mimetype ?? null, parsed, by: u.id,
      });
      res.status(201).json({ import_id: id, name: req.file?.originalname ?? grid.title, source, tabs: parsed.map(tabPreview) });
    } catch (err) { fail(res, err); }
  }));

  app.post(`${P}/archive/imports/:id/commit`, asyncHandler(async (req, res) => {
    const u = await need(res, "settings"); if (!u) return;
    const tabs = Array.isArray(req.body?.tabs) ? req.body.tabs.map(String).slice(0, 50) : [];
    if (!tabs.length) return sendError(res, 400, "Choose at least one tab to import.");
    const imp = await getImport(Number(req.params.id));
    if (!imp) return sendError(res, 404, "That preview has expired. Upload the sheet again.");
    if (imp.status !== "preview") return sendError(res, 409, "That sheet has already been imported.");
    const result = await commitImport(imp.id, tabs, req.body?.copies !== false, u.id);
    await logActivity({ actor_id: u.id, action: "archive_imported", detail: { import_id: imp.id, name: imp.name, tabs, ...result } });
    res.json(result);
  }));

  app.get(`${P}/archive/imports/:id/file`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (!u.manager) return sendError(res, 403, "Past work is for the Content Admin and Content Leads.");
    const f = await importFile(Number(req.params.id));
    if (!f) return sendError(res, 404, "Nerve keeps no file for that import (it was read from Google Sheets).");
    res.setHeader("Content-Type", f.mime);
    res.setHeader("Content-Disposition", dispositionName(f.name, "tracker.xlsx").replace(/^inline/, "attachment"));
    res.send(f.data);
  }));

  app.delete(`${P}/archive/imports/:id`, asyncHandler(async (req, res) => {
    const u = await need(res, "settings"); if (!u) return;
    const imp = await getImport(Number(req.params.id));
    if (!imp || imp.status !== "imported") return sendError(res, 404, "That import is not in Past work.");
    const removed = await undoImport(imp.id);
    await logActivity({ actor_id: u.id, action: "archive_undone", detail: { import_id: imp.id, name: imp.name, removed } });
    res.json({ removed });
  }));

  /* Copies of every Google file Past work links to (for imports made without them), and a nudge to fetch now. */
  app.post(`${P}/archive/copies`, asyncHandler(async (_req, res) => {
    const u = await need(res, "settings"); if (!u) return;
    const queued = await queueAllArchiveCopies(u.id);
    captureDocuments(40).catch(e => console.error("Content Desk copies failed:", e));
    res.json({ queued, copies: await docCounts("d.archive_id IS NOT NULL") });
  }));

  /* ─── Desk overview & accountability ─────────────────────────────────── */

  app.get(`${P}/summary`, asyncHandler(async (_req, res) => {
    const u = await deskUser(res); if (!u) return;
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
    /* Every lead still waiting for someone, however far ahead — and anything the
       lead form brought in this week about something that has already happened. */
    const waiting = (await listLeads({ status: "new", from: new Date(now.getTime() - 60 * 86_400_000).toISOString() }))
      .filter(l => l.assignments.length === 0 && (new Date(l.starts_at).getTime() > now.getTime() - 86_400_000
        || (l.source === "public_link" && new Date(l.created_at).getTime() > now.getTime() - 7 * 86_400_000)));
    const pipeline = stageCounts(await boardWindow(60));
    const published = (await listBlogs({ statuses: ["published"] }))
      .sort((a, b) => String(b.published_at).localeCompare(String(a.published_at))).slice(0, 6);
    res.json({
      pipeline, published, to_assign: waiting.slice(0, 12),
      counts: {
        new_leads: waiting.length,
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
    if (!await need(res, "board")) return;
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
    const u = await deskUser(res); if (!u) return;
    res.json(await listNotifications(u.id));
  }));

  app.post(`${P}/notifications/read`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const ids = req.body?.ids === "all" ? "all" : (Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isFinite) : []);
    await markNotificationsRead(u.id, ids);
    res.json(await listNotifications(u.id));
  }));

  /* ─── Settings & the Google connection ───────────────────────────────── */

  /* The link goes to people outside Nerve, so it always points at the live site (config.publicAppUrl). */
  const leadUrl = (token: string) => `${config.publicAppUrl}/lead/${token}`;

  app.get(`${P}/settings`, asyncHandler(async (_req, res) => {
    if (!await need(res, "settings")) return;
    res.json({
      report_hours: await reportHours(), lead_link: leadUrl(await leadLinkToken()), google: await contentGoogleStatus(),
      lead_permissions: await leadPermissions(),
    });
  }));

  /* What the Team Lead may do. Only the Content Admin decides — a Team Lead
     who may change settings still cannot widen their own permissions. */
  app.put(`${P}/settings/lead-permissions`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (u.desk_role !== "content_admin") return sendError(res, 403, "Only the Content Admin decides what the Team Lead can do.");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const next = { ...(await leadPermissions()) };
    for (const k of DESK_PERMISSIONS) if (typeof body[k] === "boolean") next[k] = body[k] as boolean;
    await setLeadPermissions(next);
    res.json({ lead_permissions: next });
  }));

  /* Blog reviewers and publishers: desk jobs the Content Admin hands out. */
  app.get(`${P}/settings/member-roles`, asyncHandler(async (_req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (u.desk_role !== "content_admin") return sendError(res, 403, "Only the Content Admin names blog reviewers and publishers.");
    res.json({ members: await listMemberRoles() });
  }));

  app.put(`${P}/settings/member-roles/:userId`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    if (u.desk_role !== "content_admin") return sendError(res, 403, "Only the Content Admin names blog reviewers and publishers.");
    const members = await listMemberRoles();
    const m = members.find(x => x.id === String(req.params.userId));
    if (!m) return sendError(res, 404, "That person isn't on the content team.");
    await setMemberRoles(m.id, {
      blog_reviewer: typeof req.body?.blog_reviewer === "boolean" ? req.body.blog_reviewer : m.blog_reviewer,
      publisher: typeof req.body?.publisher === "boolean" ? req.body.publisher : m.publisher,
    });
    res.json({ members: await listMemberRoles() });
  }));

  app.put(`${P}/settings`, asyncHandler(async (req, res) => {
    if (!await need(res, "settings")) return;
    const h = Number(req.body?.report_hours);
    if (!Number.isInteger(h) || h < 1 || h > 336) return sendError(res, 400, "Give the report deadline in whole hours (1–336).");
    await setReportHours(h);
    res.json({ report_hours: h });
  }));

  app.post(`${P}/settings/lead-link/rotate`, asyncHandler(async (_req, res) => {
    if (!await need(res, "settings")) return;
    res.json({ lead_link: leadUrl(await leadLinkToken(true)) });
  }));

  const googleCall = (fn: (req: express.Request, u: DeskUser) => Promise<unknown>) => asyncHandler(async (req, res) => {
    const u = await need(res, "settings"); if (!u) return;
    try { await fn(req, u); res.json({ google: await contentGoogleStatus() }); } catch (err) { fail(res, err); }
  });
  app.get(`${P}/google/status`, asyncHandler(async (_req, res) => {
    if (!await need(res, "settings")) return;
    res.json({ google: await contentGoogleStatus() });
  }));
  app.put(`${P}/google/client`, googleCall(req => saveContentGoogleClient(String(req.body?.client_id ?? ""), String(req.body?.client_secret ?? ""))));
  app.put(`${P}/google/expected`, googleCall(req => setContentExpectedAccount(String(req.body?.email ?? ""))));
  app.put(`${P}/google/folder`, googleCall(req => useContentPhotoFolder(String(req.body?.link ?? ""))));
  app.put(`${P}/google/sheet`, googleCall(req => useTrackerSheet(String(req.body?.link ?? ""), req.body?.tab ? String(req.body.tab) : null)));
  app.post(`${P}/google/disconnect`, googleCall(() => disconnectContentGoogle()));
  app.get(`${P}/google/connect`, asyncHandler(async (_req, res) => {
    const u = await need(res, "settings"); if (!u) return;
    try { res.json({ url: await contentGoogleAuthUrl(u.id) }); } catch (err) { fail(res, err); }
  }));
  /* Google sends the browser back here. A full-page redirect into Settings
     (no popup, no inline script — the live CSP forbids one). */
  app.get(`${P}/google/callback`, asyncHandler(async (req, res) => {
    const u = await deskUser(res); if (!u) return;
    const back = (q: string) => res.redirect(`/content/desk/settings?${q}`);
    const q = req.query as Record<string, string | undefined>;
    if (q.error) return back(`google_error=${encodeURIComponent(q.error === "access_denied" ? "You cancelled the Google sign-in." : q.error)}`);
    if (!q.code || !q.state || !verifyContentGoogleState(q.state, u.id)) return back(`google_error=${encodeURIComponent("That sign-in link expired. Press Connect again.")}`);
    try {
      const { email } = await completeContentGoogleConnect(q.code, u.id);
      await wakeCaptures();
      back(`google=${encodeURIComponent(email)}`);
    } catch (err) {
      back(`google_error=${encodeURIComponent(err instanceof Error ? err.message : "Google sign-in failed.")}`);
    }
  }));

  /* ─── Public lead form (no login) ────────────────────────────────────── */

  /* Generous, and only counting what is sent in: everyone on campus shares one
     address, so a tight limit would turn real people away. */
  const publicLimiter = rateLimit({ windowMs: 15 * 60_000, max: 60, standardHeaders: true, legacyHeaders: false,
    skip: req => req.method === "GET",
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
        contact_email: z.string().trim().toLowerCase().max(200).email("We need your email to tell you who is coming."),
        contact_phone: z.string().trim().min(6, "Add a phone number we can reach you on.").max(40),
        organisation: z.string().trim().max(160).default(""),
        speakers: z.string().trim().max(500).default(""),
        audience: z.string().trim().max(80).default(""),
        coverage: z.array(z.enum(["Report / article", "Photographs", "Interviews"])).max(3).default([]),
      }).parse(req.body);
      if (b.ends_at && Date.parse(b.ends_at) <= Date.parse(b.starts_at)) throw new DeskError("The end time is before the start.");
      const details = [
        b.details.trim(), b.speakers && `Speakers / guests: ${b.speakers}`, b.audience && `Expected audience: ${b.audience}`,
        b.coverage.length && `They would like: ${b.coverage.join(", ")}`,
      ].filter(Boolean).join("\n");
      const lead = await createLead({
        title: b.title, details, domain: b.domain, venue: b.venue, starts_at: b.starts_at, ends_at: b.ends_at ?? null,
        source: "public_link", source_note: b.organisation, contact_name: b.contact_name, contact_phone: b.contact_phone, contact_email: b.contact_email,
        priority: 2, series_id: null,
      }, null);
      await notifyManagers({
        kind: "lead_new", title: `New lead via the link: ${lead.title}`,
        body: `From ${b.contact_name}${b.organisation ? ` (${b.organisation})` : ""}. ${fmtIst(lead.starts_at)}${lead.venue ? ` · ${lead.venue}` : ""}.`,
        path: `/content/desk/leads?lead=${lead.id}`, mail: true,
      }, undefined, "assign");
      acknowledgeLead(lead).catch(e => console.error("[content-desk] acknowledgement failed:", e instanceof Error ? e.message : e));
      res.status(201).json({ ok: true });
    } catch (err) { fail(res, err); }
  }));
}
