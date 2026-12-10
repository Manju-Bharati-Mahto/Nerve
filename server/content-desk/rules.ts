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
    i.body,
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
