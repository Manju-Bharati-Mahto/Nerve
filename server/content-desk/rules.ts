/**
 * Content Desk — the rules of the coverage workflow, as pure functions.
 * See docs/CONTENT_DESK_ARCHITECTURE.md §5. Nothing here touches the database,
 * so every rule is tested on its own (rules.test.ts).
 */

export const DOMAINS = [
  "Session / lecture",
  "Placement",
  "MoU",
  "Internship",
  "Field visit",
  "Research",
  "Achievement",
  "Innovation",
  "Event",
  "Other",
] as const;
export type Domain = (typeof DOMAINS)[number];

export const LEAD_SOURCES = ["watcher_group", "connection", "public_link", "self", "other"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_STATUSES = ["new", "planned", "covered", "dropped"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const ASSIGNMENT_ROLES = ["reporter", "interviewer", "photos"] as const;
export type AssignmentRole = (typeof ASSIGNMENT_ROLES)[number];

export const REPORT_STATUSES = [
  "draft", "submitted", "in_review", "changes_requested", "approved", "sent",
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** 1 = do first, 2 = normal, 3 = when there is time. */
export type Priority = 1 | 2 | 3;

export const DEFAULT_REPORT_HOURS = 48;
/** A report sent back gets this long to be fixed. */
export const RESUBMIT_HOURS = 24;
/** A session with no end time is taken to last this long. */
const DEFAULT_SESSION_HOURS = 2;

const HOUR = 3_600_000;

// ── Deadlines ──────────────────────────────────────────────────────────────

/**
 * When a report is due: the end of the person's slot, else the end of the
 * session, else its start plus two hours — then `reportHours` on top.
 */
export function reportDueAt(
  lead: { starts_at: string | Date; ends_at?: string | Date | null },
  slotEnd: string | Date | null | undefined,
  reportHours: number = DEFAULT_REPORT_HOURS,
): Date {
  const end = slotEnd ? new Date(slotEnd)
    : lead.ends_at ? new Date(lead.ends_at)
    : new Date(new Date(lead.starts_at).getTime() + DEFAULT_SESSION_HOURS * HOUR);
  return new Date(end.getTime() + reportHours * HOUR);
}

export type DeadlineState = "done" | "ok" | "soon" | "urgent" | "overdue";

/** How close a deadline is: soon < 24 h, urgent < 6 h. */
export function deadlineState(dueAt: string | Date, now: Date, submitted: boolean): DeadlineState {
  if (submitted) return "done";
  const left = new Date(dueAt).getTime() - now.getTime();
  if (left < 0) return "overdue";
  if (left < 6 * HOUR) return "urgent";
  if (left < 24 * HOUR) return "soon";
  return "ok";
}

/**
 * Which reminder a report is due for right now, or null. Each kind is sent
 * once (the caller dedupes on report id + kind); the escalation to managers
 * waits until a day past the deadline.
 */
export type ReminderKind = "due_24h" | "due_6h" | "overdue" | "overdue_escalate";
export function reminderDue(dueAt: string | Date, now: Date): ReminderKind | null {
  const left = new Date(dueAt).getTime() - now.getTime();
  if (left <= -24 * HOUR) return "overdue_escalate";
  if (left <= 0) return "overdue";
  if (left <= 6 * HOUR) return "due_6h";
  if (left <= 24 * HOUR) return "due_24h";
  return null;
}

/** Whether a report was (or is being) handed in late. */
export function isLate(dueAt: string | Date, submittedAt: string | Date | null, now: Date): boolean {
  const at = submittedAt ? new Date(submittedAt) : now;
  return at.getTime() > new Date(dueAt).getTime();
}

// ── Clashes and order of work ──────────────────────────────────────────────

export interface Booking {
  assignment_id?: string;
  lead_id: string;
  title: string;
  domain: string;
  starts_at: string | Date;
  ends_at: string | Date | null;
}

/** An IST calendar day, "YYYY-MM-DD" — the team plans in IST. */
export function istDay(d: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(d));
}

function span(b: Pick<Booking, "starts_at" | "ends_at">): [number, number] {
  const s = new Date(b.starts_at).getTime();
  const e = b.ends_at ? new Date(b.ends_at).getTime() : s + DEFAULT_SESSION_HOURS * HOUR;
  return [s, Math.max(e, s)];
}

export interface Clash {
  with: Booking;
  /** The times overlap — the person cannot be in both. */
  overlap: boolean;
  /** Same day, a different domain — the Law-and-NCIRR problem. */
  otherDomain: boolean;
}

/**
 * What booking `next` would clash with among a person's `existing` bookings:
 * overlapping times, or the same IST day in a different domain.
 */
export function findClashes(next: Booking, existing: Booking[]): Clash[] {
  const [ns, ne] = span(next);
  const day = istDay(next.starts_at);
  const out: Clash[] = [];
  for (const b of existing) {
    if (b.lead_id === next.lead_id) continue;
    const [bs, be] = span(b);
    const overlap = ns < be && bs < ne;
    const sameDay = istDay(b.starts_at) === day;
    const otherDomain = sameDay && b.domain !== next.domain;
    if (overlap || otherDomain) out.push({ with: b, overlap, otherDomain });
  }
  return out;
}

export interface QueueItem {
  priority: number;
  due_at: string | Date;
  status: ReportStatus;
}

/**
 * The order a person should work in: anything sent back first, then by
 * priority, then by the nearest deadline. Finished work is not in the queue.
 */
export function workOrder<T extends QueueItem>(items: T[]): T[] {
  const open = items.filter(i => i.status === "draft" || i.status === "changes_requested");
  return open.sort((a, b) => {
    const back = Number(b.status === "changes_requested") - Number(a.status === "changes_requested");
    if (back) return back;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return new Date(a.due_at).getTime() - new Date(b.due_at).getTime();
  });
}

// ── Report state machine ───────────────────────────────────────────────────

export type ReportAction = "submit" | "start_review" | "approve" | "send_back" | "send";

const TRANSITIONS: Record<ReportAction, { from: ReportStatus[]; to: ReportStatus }> = {
  submit:       { from: ["draft", "changes_requested"], to: "submitted" },
  start_review: { from: ["submitted"], to: "in_review" },
  approve:      { from: ["submitted", "in_review"], to: "approved" },
  send_back:    { from: ["submitted", "in_review", "approved"], to: "changes_requested" },
  send:         { from: ["approved"], to: "sent" },
};

/** The status an action leads to, or an error message when it is not allowed now. */
export function transition(status: ReportStatus, action: ReportAction): { ok: true; to: ReportStatus } | { ok: false; error: string } {
  const t = TRANSITIONS[action];
  if (!t.from.includes(status)) {
    return { ok: false, error: `This report is ${statusLabel(status).toLowerCase()} — it can't be ${ACTION_PAST[action]} now.` };
  }
  return { ok: true, to: t.to };
}

const ACTION_PAST: Record<ReportAction, string> = {
  submit: "submitted", start_review: "reviewed", approve: "approved", send_back: "sent back", send: "sent to the tracker",
};

export function statusLabel(s: ReportStatus): string {
  return ({
    draft: "Draft", submitted: "Submitted", in_review: "In review", changes_requested: "Sent back",
    approved: "Approved", sent: "In tracker",
  } as const)[s];
}

export interface ReviewChecklist {
  facts: boolean;
  website_ok: boolean;
  linkedin: boolean;
  sensitive_removed: boolean;
}
export const CHECKLIST_LABELS: Record<keyof ReviewChecklist, string> = {
  facts: "Facts, names and designations checked",
  website_ok: "Suitable for the university website",
  linkedin: "LinkedIn attached (or not needed)",
  sensitive_removed: "Nothing that shouldn't be there",
};

/** Approval needs every box ticked. Returns what is still missing. */
export function checklistMissing(c: Partial<ReviewChecklist> | null | undefined): string[] {
  return (Object.keys(CHECKLIST_LABELS) as (keyof ReviewChecklist)[])
    .filter(k => !c?.[k]).map(k => CHECKLIST_LABELS[k]);
}

/**
 * A series that holds its reports: are they all in? Counts the series'
 * assignments whose report has left draft (submitted or beyond).
 */
export function seriesComplete(reports: { status: ReportStatus }[]): { submitted: number; total: number; complete: boolean } {
  const total = reports.length;
  const submitted = reports.filter(r => r.status !== "draft" && r.status !== "changes_requested").length;
  return { submitted, total, complete: total > 0 && submitted === total };
}

// ── Accountability ─────────────────────────────────────────────────────────

export interface PersonStats {
  user_id: string;
  assigned: number;
  submitted: number;
  on_time: number;
  late: number;
  overdue_open: number;
  sent_back: number;
  /** on_time / submitted, 0..1; null before anything was submitted. */
  on_time_rate: number | null;
  avg_hours_to_submit: number | null;
}

export function personStats(
  userId: string,
  rows: { due_at: string | Date; submitted_at: string | Date | null; status: ReportStatus; sent_back_count: number; session_end: string | Date }[],
  now: Date,
): PersonStats {
  const submittedRows = rows.filter(r => r.submitted_at);
  const onTime = submittedRows.filter(r => !isLate(r.due_at, r.submitted_at, now)).length;
  const hours = submittedRows.map(r => (new Date(r.submitted_at!).getTime() - new Date(r.session_end).getTime()) / HOUR)
    .filter(h => Number.isFinite(h) && h >= 0);
  return {
    user_id: userId,
    assigned: rows.length,
    submitted: submittedRows.length,
    on_time: onTime,
    late: submittedRows.length - onTime,
    overdue_open: rows.filter(r => !r.submitted_at && new Date(r.due_at).getTime() < now.getTime()).length,
    sent_back: rows.reduce((s, r) => s + (r.sent_back_count || 0), 0),
    on_time_rate: submittedRows.length ? onTime / submittedRows.length : null,
    avg_hours_to_submit: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
  };
}

// ── The tracker row ────────────────────────────────────────────────────────

export const TRACKER_HEADERS = [
  "Date", "Title", "Domain", "Venue", "Reporter(s)", "Report", "People / quotes", "LinkedIn",
  "Photos folder", "Reviewed by", "Nerve link", "Sent on",
] as const;

export interface TrackerInput {
  starts_at: string | Date;
  title: string;
  headline: string;
  domain: string;
  venue: string;
  reporters: string[];
  /** The report itself: the reporter's doc link, or Nerve's link to their PDF. */
  document?: string;
  /** The reporter's note, if they wrote one. */
  body: string;
  people: { name: string; designation?: string; linkedin?: string; quote?: string }[];
  links: string[];
  photo_folder_url: string | null;
  reviewer: string | null;
  nerve_url: string;
  sent_at: Date;
}

/** Google Sheets caps a cell at 50,000 characters. */
const CELL_MAX = 49_000;
const cell = (s: string) => {
  /* A cell starting with = + - @ would be read as a formula — a report quoting
     "=HYPERLINK(...)" must stay text. */
  const t = s.length > CELL_MAX ? `${s.slice(0, CELL_MAX)}…` : s;
  return /^[=+\-@]/.test(t) ? `'${t}` : t;
};

/** One row for the PU internal tracker, in TRACKER_HEADERS order. */
export function trackerRow(i: TrackerInput): string[] {
  const people = i.people.map(p => [p.name, p.designation].filter(Boolean).join(", ") + (p.quote ? ` — “${p.quote}”` : "")).join("\n");
  const linkedin = [...i.people.map(p => p.linkedin ?? ""), ...i.links].filter(l => /linkedin\.com/i.test(l));
  return [
    istDay(i.starts_at),
    i.headline.trim() || i.title,
    i.domain,
    i.venue,
    i.reporters.join(", "),
    [i.document ?? "", i.body.trim()].filter(Boolean).join("\n\n"),
    people,
    [...new Set(linkedin)].join("\n"),
    i.photo_folder_url ?? "",
    i.reviewer ?? "",
    i.nerve_url,
    istDay(i.sent_at),
  ].map(cell);
}

/** The knowledge-base entry type a domain is filed under (src/lib/constants CONTENT_TYPES). */
export function entryTypeFor(domain: string): string {
  switch (domain) {
    case "Research": case "Innovation": return "Research";
    case "Placement": case "Internship": case "Achievement": case "Field visit": return "Student activity";
    case "MoU": return "Policy";
    case "Session / lecture": return "Faculty";
    default: return "Program update";
  }
}

// ── Validation helpers ─────────────────────────────────────────────────────

export function asPriority(v: unknown): Priority {
  const n = Number(v);
  return n === 1 || n === 3 ? n : 2;
}

export function isHttpUrl(s: string): boolean {
  try { const u = new URL(s); return u.protocol === "https:" || u.protocol === "http:"; } catch { return false; }
}

/* ─── Who may do what ─────────────────────────────────────────────────────
   Content Admin (ma'am) always has every permission. The Team Lead has the
   set the Content Admin chooses in Desk settings. Members have none: they
   bring in leads and write their own reports. */

export const DESK_PERMISSIONS = ["board", "assign", "review", "approve", "tracker", "settings"] as const;
export type DeskPermission = (typeof DESK_PERMISSIONS)[number];
export type DeskPermissions = Record<DeskPermission, boolean>;

/** What a Team Lead may do until the Content Admin changes it. */
export const LEAD_DEFAULT_PERMISSIONS: DeskPermissions = {
  board: true, assign: true, review: true, approve: true, tracker: true, settings: false,
};

const NONE: DeskPermissions = { board: false, assign: false, review: false, approve: false, tracker: false, settings: false };
const ALL: DeskPermissions = { board: true, assign: true, review: true, approve: true, tracker: true, settings: true };

/** A stored team-lead permission set, with anything missing or malformed at its default. */
export function parseLeadPermissions(raw: unknown): DeskPermissions {
  let v: unknown = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { v = null; } }
  const out = { ...LEAD_DEFAULT_PERMISSIONS };
  if (v && typeof v === "object") {
    for (const k of DESK_PERMISSIONS) {
      const x = (v as Record<string, unknown>)[k];
      if (typeof x === "boolean") out[k] = x;
    }
  }
  return out;
}

export type DeskRole = "content_admin" | "team_lead" | "member";

/** The desk role a Nerve account holds: super admins count as Content Admin. */
export function deskRoleOf(role: string, team: string | null | undefined): DeskRole | null {
  if (role === "super_admin") return "content_admin";
  if (team !== "content") return null;
  if (role === "admin") return "content_admin";
  if (role === "sub_admin") return "team_lead";
  if (role === "user") return "member";
  return null;
}

export function permissionsFor(deskRole: DeskRole, lead: DeskPermissions): DeskPermissions {
  if (deskRole === "content_admin") return { ...ALL };
  if (deskRole === "team_lead") return { ...lead };
  return { ...NONE };
}

/* ─── Blogs ───────────────────────────────────────────────────────────────
   Once a report is approved it reaches the Content Admin, who writes one or
   more blogs from it (each a doc link), and hands each to a blog reviewer.
   A reviewed blog goes to the publisher, who attaches the live link. */

export const BLOG_STATUSES = ["writing", "in_review", "changes_requested", "reviewed", "published"] as const;
export type BlogStatus = (typeof BLOG_STATUSES)[number];
export type BlogAction = "submit" | "approve" | "pass" | "send_back" | "publish";

const BLOG_MOVES: Record<BlogAction, { from: BlogStatus[]; to: BlogStatus }> = {
  submit: { from: ["writing", "changes_requested"], to: "in_review" },
  approve: { from: ["in_review"], to: "reviewed" },
  // The Content Admin can pass a finished blog straight to the publisher, with or without a reviewer.
  pass: { from: ["writing", "changes_requested", "in_review"], to: "reviewed" },
  // The reviewer sends it back while reviewing; the publisher may still return a reviewed blog.
  send_back: { from: ["in_review", "reviewed"], to: "changes_requested" },
  publish: { from: ["reviewed"], to: "published" },
};

export function blogTransition(status: BlogStatus, action: BlogAction): { ok: true; to: BlogStatus } | { ok: false; error: string } {
  const m = BLOG_MOVES[action];
  if (m.from.includes(status)) return { ok: true, to: m.to };
  const what: Record<BlogStatus, string> = {
    writing: "still being written", in_review: "with the blog reviewer", changes_requested: "back with the writer",
    reviewed: "waiting for the publisher", published: "already published",
  };
  return { ok: false, error: `This blog is ${what[status]}.` };
}

export const BLOG_STATUS_LABEL: Record<BlogStatus, string> = {
  writing: "Writing", in_review: "With reviewer", changes_requested: "Back to writer", reviewed: "To publish", published: "Published",
};

/** A link someone can open: a Google Doc, Drive file, or any web page. */
export function isDocLink(s: string): boolean {
  return isHttpUrl(s);
}

/* ─── The live board ───────────────────────────────────────────────────────
   Every piece of work as one row, like the team's tracker sheet: a lead with
   nobody on it, or one row per report, and one more row for each extra blog
   written from the same report. Each row says where the work is, who it is
   waiting on, and since when. */

export const BOARD_STAGES = ["unassigned", "reporting", "lead_review", "admin", "blog_review", "publisher", "live", "dropped"] as const;
export type BoardStage = (typeof BOARD_STAGES)[number];
export const BOARD_STAGE_LABEL: Record<BoardStage, string> = {
  unassigned: "Not assigned", reporting: "With reporter", lead_review: "With Content Lead", admin: "With Content Admin",
  blog_review: "Blog review", publisher: "With publisher", live: "Live", dropped: "Dropped",
};
/** The board's cells, in order. A comment is pinned to one of these (or to the whole row). */
export const BOARD_COLUMNS = ["date", "topic", "stage", "reporter", "due", "report", "lead_review", "photos", "blog", "blog_review", "publish"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number] | "row";

export interface BoardLeadIn {
  id: string; title: string; domain: string; venue: string; starts_at: string; priority: Priority; status: LeadStatus;
  source: LeadSource; created_by_name: string | null; created_at: string; series_name: string | null;
  assignments: Array<{ report_id: string }>;
}
export interface BoardReportIn {
  id: string; lead_id: string; author_id: string; author_name: string; role: AssignmentRole; status: ReportStatus;
  headline: string; due_at: string; submitted_at: string | null; first_submitted_at: string | null;
  doc_url: string; file_name: string | null; reviewer_id: string | null; reviewer_name: string | null;
  sent_back_count: number; approved_at: string | null; photo_count: number; no_photos: boolean; photo_folder_url: string | null;
  sent_at: string | null; updated_at: string;
}
export interface BoardBlogIn {
  id: string; report_id: string; title: string; doc_url: string; status: BlogStatus;
  writer_id: string | null; writer_name: string | null; reviewer_id: string | null; reviewer_name: string | null;
  publisher_id: string | null; publisher_name: string | null;
  submitted_at: string | null; reviewed_at: string | null; published_at: string | null; live_url: string; medium_url: string;
  created_at: string; updated_at: string;
}

export interface BoardRow {
  key: string; lead_id: string; report_id: string | null; blog_id: string | null;
  /** A second (third…) blog from the same report: its report cells are left blank, as in the sheet. */
  continuation: boolean;
  lead: { title: string; domain: string; venue: string; starts_at: string; priority: Priority; status: LeadStatus; source: LeadSource; by: string | null; series: string | null };
  report: (Omit<BoardReportIn, "lead_id"> & { late: boolean }) | null;
  blog: BoardBlogIn | null;
  stage: BoardStage;
  /** Who it is waiting on: a person's name, or a role when nobody in particular holds it. */
  owner: string; owner_id: string | null;
  /** When it reached this stage, if known. */
  since: string | null;
}

export function boardStage(lead: Pick<BoardLeadIn, "status" | "created_at">, report: BoardReportIn | null, blog: BoardBlogIn | null):
  Pick<BoardRow, "stage" | "owner" | "owner_id" | "since"> {
  if (lead.status === "dropped") return { stage: "dropped", owner: "—", owner_id: null, since: null };
  if (!report) return { stage: "unassigned", owner: "Content Lead", owner_id: null, since: lead.created_at };
  if (report.status === "draft" || report.status === "changes_requested") {
    return { stage: "reporting", owner: report.author_name, owner_id: report.author_id, since: report.status === "changes_requested" ? report.updated_at : null };
  }
  if (report.status === "submitted" || report.status === "in_review") {
    return { stage: "lead_review", owner: report.reviewer_name ?? "Content Lead", owner_id: report.reviewer_id, since: report.submitted_at };
  }
  // Approved (in the tracker or not): from here it is the blog's journey.
  if (!blog) return { stage: "admin", owner: "Content Admin", owner_id: null, since: report.approved_at };
  switch (blog.status) {
    case "writing": case "changes_requested":
      return { stage: "admin", owner: blog.writer_name ?? "Content Admin", owner_id: blog.writer_id, since: blog.status === "writing" ? blog.created_at : blog.updated_at };
    case "in_review": return { stage: "blog_review", owner: blog.reviewer_name ?? "Blog reviewer", owner_id: blog.reviewer_id, since: blog.submitted_at };
    case "reviewed": return { stage: "publisher", owner: "Publisher", owner_id: null, since: blog.reviewed_at };
    case "published": return { stage: "live", owner: blog.publisher_name ?? "Publisher", owner_id: blog.publisher_id, since: blog.published_at };
  }
}

/** The board rows, newest session first. */
export function buildBoard(leads: BoardLeadIn[], reports: BoardReportIn[], blogs: BoardBlogIn[], now: Date): BoardRow[] {
  const reportsByLead = new Map<string, BoardReportIn[]>();
  for (const r of reports) reportsByLead.set(r.lead_id, [...(reportsByLead.get(r.lead_id) ?? []), r]);
  const blogsByReport = new Map<string, BoardBlogIn[]>();
  // Timestamps arrive as strings from JSON and as Dates from Postgres: compare them as times.
  const ms = (d: string | Date) => new Date(d).getTime();
  for (const b of [...blogs].sort((x, y) => ms(x.created_at) - ms(y.created_at))) blogsByReport.set(b.report_id, [...(blogsByReport.get(b.report_id) ?? []), b]);

  const rows: BoardRow[] = [];
  for (const l of [...leads].sort((a, b) => ms(b.starts_at) - ms(a.starts_at) || a.id.localeCompare(b.id))) {
    const lead = {
      title: l.title, domain: l.domain, venue: l.venue, starts_at: l.starts_at, priority: l.priority, status: l.status,
      source: l.source, by: l.created_by_name, series: l.series_name,
    };
    const rs = reportsByLead.get(l.id) ?? [];
    if (!rs.length) {
      rows.push({ key: `lead:${l.id}`, lead_id: l.id, report_id: null, blog_id: null, continuation: false, lead, report: null, blog: null, ...boardStage(l, null, null) });
      continue;
    }
    for (const r of rs) {
      const { lead_id: _omit, ...rest } = r;
      const report = { ...rest, late: isLate(r.due_at, r.first_submitted_at ?? r.submitted_at, now) };
      const bs = blogsByReport.get(r.id) ?? [];
      if (!bs.length) {
        rows.push({ key: `rep:${r.id}`, lead_id: l.id, report_id: r.id, blog_id: null, continuation: false, lead, report, blog: null, ...boardStage(l, r, null) });
        continue;
      }
      bs.forEach((b, i) => rows.push({
        key: i === 0 ? `rep:${r.id}` : `blog:${b.id}`, lead_id: l.id, report_id: r.id, blog_id: b.id, continuation: i > 0,
        lead, report, blog: b, ...boardStage(l, r, b),
      }));
    }
  }
  return rows;
}

export function stageCounts(rows: BoardRow[]): Record<BoardStage, number> {
  const c = Object.fromEntries(BOARD_STAGES.map(s => [s, 0])) as Record<BoardStage, number>;
  for (const r of rows) c[r.stage]++;
  return c;
}

/* ─── Who sees which blog ──────────────────────────────────────────────────
   The publisher gets only finished work: blogs a reviewer (or the Content
   Admin) has passed, and the ones already live. A blog reviewer sees the
   blogs given to them. The Content Admin and Team Leads see them all. */

export function canSeeBlog(
  u: { manager: boolean; id: string; blogs: { write: boolean; review: boolean; publish: boolean } },
  b: { status: BlogStatus; reviewer_id: string | null },
): boolean {
  if (u.manager || u.blogs.write) return true;
  if (u.blogs.review && b.reviewer_id === u.id) return true;
  return u.blogs.publish && (b.status === "reviewed" || b.status === "published");
}

/* ─── Telling the contact who is coming ────────────────────────────────────
   Whoever sent the lead in hears who is attending once people are assigned,
   and again when the team, the time or the place changes. The key is what
   they were last told, so the same thing is never sent twice. */

export interface ContactLeadIn {
  title: string; starts_at: string | Date; venue: string; status: string;
  contact_email: string; contact_told_key: string;
  assignments: Array<{ user_name: string; role: string; slot_start: string | Date | null }>;
}

export function contactNotice(l: ContactLeadIn, now: Date): { kind: "none" | "team" | "update" | "withdrawn"; key: string } {
  const iso = (d: string | Date | null) => d ? new Date(d).toISOString() : "";
  const team = l.status === "dropped" ? [] : l.assignments.map(a => `${a.user_name}|${a.role}|${iso(a.slot_start)}`).sort();
  const key = team.length ? JSON.stringify([l.contact_email, iso(l.starts_at), l.venue, ...team]) : "";
  if (!l.contact_email || new Date(l.starts_at).getTime() <= now.getTime() || key === l.contact_told_key) return { kind: "none", key };
  if (!key) return { kind: "withdrawn", key };
  // A different address has been told nothing yet.
  const toldAddress = l.contact_told_key ? (JSON.parse(l.contact_told_key) as string[])[0] : null;
  return { kind: toldAddress === l.contact_email ? "update" : "team", key };
}

/* ─── A published blog, as Ask AI stores it ─────────────────────────────── */

/** The name Ask AI cites. Ends in the blog's id, so it can be replaced and never collides. */
export function ragFileName(b: { id: string; title: string }): string {
  const title = b.title.normalize("NFKD").replace(/[^A-Za-z0-9 ]+/g, " ").replace(/ +/g, " ").trim().slice(0, 80).trim();
  return `Blog - ${title || "Untitled"} - ${b.id.slice(-8)}.txt`;
}

const RAG_SOURCE_EVERY = 1500;

/**
 * The blog's text under a short heading, so an answer can give the date, the
 * topic, the doc's link and the live link. Ask AI reads a document in pieces
 * and answers from the few that match, so the links are repeated through a
 * long blog — between paragraphs — and whichever piece it finds can cite them.
 */
export function ragDocument(b: { doc_url: string; title: string; lead_title: string; domain: string; starts_at: string | Date; published_at: string | Date | null; live_url: string; author_name: string }, text: string): string {
  const links = [b.doc_url && `Document: ${b.doc_url}`, b.live_url && `Live blog: ${b.live_url}`].filter(Boolean);
  const source = `[Source: ${b.title}. ${links.join(" . ")}]`;
  const body: string[] = [];
  let since = 0;
  for (const p of text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim().split(/\n{2,}/).filter(x => x.trim())) {
    if (since >= RAG_SOURCE_EVERY) { body.push(source); since = 0; }
    body.push(p);
    since += p.length;
  }
  return [
    b.title,
    `Parul University blog. Topic: ${b.lead_title} (${b.domain}). Event date: ${istDay(b.starts_at)}.${b.published_at ? ` Published: ${istDay(b.published_at)}.` : ""} Reported by ${b.author_name}.`,
    ...links,
    "",
    body.join("\n\n"),
    "",
  ].join("\n");
}

/* ─── A topic's history ────────────────────────────────────────────────────
   Everything that happened to a lead, oldest first, and for each step what
   followed it (and how long that took) — or that nothing has yet. A step is
   followed by the next step on the same piece of work: the lead, one report
   (and the blogs written from it), or one blog. */

export interface HistoryIn {
  id: string; kind: "activity" | "comment"; at: string | Date; action: string; actor_name: string | null;
  detail: Record<string, unknown>; report_id: string | null;
}
export interface HistoryEvent extends Omit<HistoryIn, "at"> {
  at: string; blog_id: string | null;
  next: { id: string; action: string; actor_name: string | null; detail: Record<string, unknown>; at: string; hours: number } | null;
  /** Nothing has followed this step yet: how long it has been waiting. */
  waiting_hours: number | null;
}

/** Steps that close their piece of work: nothing is expected after them. */
const HISTORY_ENDS = new Set(["blog_published", "blog_removed", "unassigned", "contact_told", "rag_imported"]);

export function buildHistory(items: HistoryIn[], now: Date): HistoryEvent[] {
  const ms = (d: string | Date) => new Date(d).getTime();
  const sorted = [...items].sort((a, b) => ms(a.at) - ms(b.at) || (a.kind === b.kind ? 0 : a.kind === "activity" ? -1 : 1));
  const events = sorted.map(e => ({
    ...e, at: new Date(e.at).toISOString(),
    blog_id: typeof e.detail.blog_id === "string" ? e.detail.blog_id : null,
  }));
  const steps = events.filter(e => e.kind === "activity");
  /** Does `later` continue the piece of work `e` belongs to? */
  const continues = (e: (typeof events)[number], later: (typeof events)[number]) =>
    e.blog_id ? later.blog_id === e.blog_id : e.report_id ? later.report_id === e.report_id : true;

  return events.map(e => {
    if (e.kind === "comment") return { ...e, next: null, waiting_hours: null };
    const n = steps.find(x => ms(x.at) >= ms(e.at) && x !== e && steps.indexOf(x) > steps.indexOf(e) && continues(e, x));
    const hours = (a: string, b: string) => Math.round(((ms(b) - ms(a)) / 3_600_000) * 10) / 10;
    return {
      ...e,
      next: n ? { id: n.id, action: n.action, actor_name: n.actor_name, detail: n.detail, at: n.at, hours: hours(e.at, n.at) } : null,
      waiting_hours: n || HISTORY_ENDS.has(e.action) ? null : hours(e.at, now.toISOString()),
    };
  });
}
