/**
 * Content Desk — the browser's API client, types and small helpers.
 * Server: server/content-desk/*. Design: docs/CONTENT_DESK_ARCHITECTURE.md.
 */

const API = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '')

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const isForm = init?.body instanceof FormData
  const res = await fetch(`${API}${path}`, {
    credentials: 'include',
    ...init,
    headers: isForm ? init?.headers : { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  const body = await res.json().catch(() => ({})) as Record<string, unknown>
  if (!res.ok) throw new Error(typeof body.message === 'string' ? body.message : `Request failed (${res.status}).`)
  return body as T
}
const post = <T,>(path: string, body?: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) })
const put = <T,>(path: string, body?: unknown) => call<T>(path, { method: 'PUT', body: JSON.stringify(body ?? {}) })
const patch = <T,>(path: string, body?: unknown) => call<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) })

// ── Types (mirror server/content-desk) ─────────────────────────────────────

export const DOMAINS = [
  'Session / lecture', 'Placement', 'MoU', 'Internship', 'Field visit', 'Research', 'Achievement', 'Innovation', 'Event', 'Other',
] as const
export type Domain = typeof DOMAINS[number]
export type LeadSource = 'watcher_group' | 'connection' | 'public_link' | 'self' | 'other'
export type LeadStatus = 'new' | 'planned' | 'covered' | 'dropped'
export type AssignmentRole = 'reporter' | 'interviewer' | 'photos'
export type ReportStatus = 'draft' | 'submitted' | 'in_review' | 'changes_requested' | 'approved' | 'sent'
export type Priority = 1 | 2 | 3

export const SOURCE_LABEL: Record<LeadSource, string> = {
  watcher_group: 'Content research group', connection: 'A connection', public_link: 'Lead link', self: 'Spotted it myself', other: 'Other',
}
export const ROLE_LABEL: Record<AssignmentRole, string> = { reporter: 'Reporter', interviewer: 'Interviewer', photos: 'Photos' }
export const PRIORITY_LABEL: Record<Priority, string> = { 1: 'Top', 2: 'Normal', 3: 'Low' }
export const STATUS_LABEL: Record<ReportStatus, string> = {
  draft: 'To write', submitted: 'Submitted', in_review: 'In review', changes_requested: 'Sent back', approved: 'Approved', sent: 'In tracker',
}
export const STATUS_TONE: Record<ReportStatus, string> = {
  draft: 'bg-muted text-muted-foreground',
  submitted: 'bg-blue-100 text-blue-700',
  in_review: 'bg-violet-100 text-violet-700',
  changes_requested: 'bg-amber-100 text-amber-800',
  approved: 'bg-emerald-100 text-emerald-700',
  sent: 'bg-teal-100 text-teal-800',
}

export type DeskPermission = 'board' | 'assign' | 'review' | 'approve' | 'tracker' | 'settings'
export type DeskPermissions = Record<DeskPermission, boolean>
export type DeskRole = 'content_admin' | 'team_lead' | 'member'
export const DESK_ROLE_LABEL: Record<DeskRole, string> = { content_admin: 'Content Admin', team_lead: 'Team Lead', member: 'Member' }

/** What each permission lets the Team Lead do — shown as the toggles in Desk settings. */
export const PERMISSION_INFO: Array<{ key: DeskPermission; label: string; hint: string }> = [
  { key: 'board', label: 'Desk overview', hint: 'The Desk page: today, overdue, double-bookings and the on-time board. Also gets the 9:00 digest and overdue escalations.' },
  { key: 'assign', label: 'Plan and assign', hint: 'Assign people to leads, set priority, drop or delete leads, create event series. Gets new-lead notices.' },
  { key: 'review', label: 'Review and send back', hint: 'Open submitted reports, correct them, send them back with a note, release a held series. Gets "report in" notices.' },
  { key: 'approve', label: 'Approve', hint: 'Final sign-off on the review checklist.' },
  { key: 'tracker', label: 'Photos and tracker', hint: 'Mark photos, send approved reports to the PU internal tracker.' },
  { key: 'settings', label: 'Desk settings', hint: 'Report deadline, the lead link and the Google connection. Never this permission list itself.' },
]

export interface DeskUser {
  id: string; name: string; role: string; team: string | null
  desk_role: DeskRole
  /** Content Admin or Team Lead — may read everyone's reports. */
  manager: boolean
  can: DeskPermissions
  /** The blog pipeline: the Content Admin writes; blog reviewers and publishers are named in Desk settings. */
  blogs: { write: boolean; review: boolean; publish: boolean }
}
export interface DeskMe {
  user: DeskUser; domains: string[]; report_hours: number
  google: { connected: boolean; photos: boolean; tracker: boolean }
}
export interface DeskPerson { id: string; name: string; email: string; role: string }

export interface Assignment {
  id: string; user_id: string; user_name: string; role: AssignmentRole
  slot_start: string | null; slot_end: string | null; note: string
  report_id: string; report_status: ReportStatus; due_at: string; submitted_at: string | null
}

export interface Lead {
  id: string; title: string; details: string; domain: string; venue: string
  starts_at: string; ends_at: string | null
  source: LeadSource; source_note: string; contact_name: string; contact_phone: string; contact_email: string
  /** The contact's "who is coming" mail: last sent, waiting to go, or why it failed. */
  contact_told_at: string | null; contact_due_at: string | null; contact_error: string | null
  priority: Priority; series_id: string | null; series_name: string | null
  status: LeadStatus; drop_reason: string
  created_by: string | null; created_by_name: string | null; created_at: string
  assignments: Assignment[]
}
export type LeadInput = Pick<Lead, 'title' | 'details' | 'domain' | 'venue' | 'starts_at' | 'ends_at' | 'source' | 'source_note' | 'contact_name' | 'contact_phone' | 'contact_email' | 'priority' | 'series_id'>

export interface Person { name: string; designation?: string; contact?: string; linkedin?: string; quote?: string }
export interface ReviewChecklist { facts: boolean; website_ok: boolean; linkedin: boolean; sensitive_removed: boolean }
export const CHECKLIST: Array<[keyof ReviewChecklist, string]> = [
  ['facts', 'Facts, names and designations checked'],
  ['website_ok', 'Suitable for the university website'],
  ['linkedin', 'LinkedIn attached (or not needed)'],
  ['sensitive_removed', "Nothing that shouldn't be there"],
]

export interface Report {
  id: string; assignment_id: string; lead_id: string; author_id: string; author_name: string
  headline: string; body: string; submitted_body: string | null; people: Person[]; links: string[]
  /** The report itself: a Google Doc / Drive link, or an uploaded PDF (file_name). */
  doc_url: string; file_name: string | null; file_size: number | null; blog_count: number
  status: ReportStatus; due_at: string; first_submitted_at: string | null; submitted_at: string | null
  sent_back_count: number; reviewer_id: string | null; reviewer_name: string | null; review_note: string
  checklist: Partial<ReviewChecklist>; approved_at: string | null
  photo_folder_id: string | null; photo_folder_url: string | null; no_photos: boolean; photo_count: number
  tracker_range: string | null; sent_at: string | null; entry_id: string | null; version: number; updated_at: string
  lead_title: string; domain: string; venue: string; starts_at: string; ends_at: string | null
  priority: Priority; series_id: string | null; series_name: string | null
  series_hold: boolean | null; series_released: boolean | null
  role: AssignmentRole; slot_start: string | null; slot_end: string | null
}
/** A published blog's place in Ask AI's knowledge base. */
export interface AskAiState { status: 'pending' | 'imported' | 'failed'; note: string | null; imported_at: string | null; configured: boolean }
export type BlogStatus = 'writing' | 'in_review' | 'changes_requested' | 'reviewed' | 'published'
export const BLOG_STATUS_LABEL: Record<BlogStatus, string> = {
  writing: 'Writing', in_review: 'With reviewer', changes_requested: 'Back to writer', reviewed: 'To publish', published: 'Published',
}
export const BLOG_STATUS_TONE: Record<BlogStatus, string> = {
  writing: 'bg-muted text-muted-foreground',
  in_review: 'bg-violet-100 text-violet-700',
  changes_requested: 'bg-amber-100 text-amber-800',
  reviewed: 'bg-blue-100 text-blue-700',
  published: 'bg-emerald-100 text-emerald-700',
}
export interface Blog {
  id: string; report_id: string; title: string; doc_url: string
  writer_id: string | null; writer_name: string | null
  reviewer_id: string | null; reviewer_name: string | null
  publisher_id: string | null; publisher_name: string | null
  status: BlogStatus; review_note: string
  submitted_at: string | null; reviewed_at: string | null; published_at: string | null
  live_url: string; medium_url: string; version: number; created_at: string; updated_at: string
  report_headline: string; lead_title: string; domain: string; starts_at: string; author_name: string
  photo_folder_url: string | null
}
export interface HistoryEvent {
  id: string; kind: 'activity' | 'comment'; at: string; action: string; actor_name: string | null
  detail: Record<string, unknown>; report_id: string | null; blog_id: string | null
  next: { id: string; action: string; actor_name: string | null; detail: Record<string, unknown>; at: string; hours: number } | null
  waiting_hours: number | null
}
export interface TopicHistory {
  lead: { id: string; title: string; starts_at: string; domain: string; venue: string; status: LeadStatus }
  reports: Record<string, string>; blogs: Record<string, string>; events: HistoryEvent[]
  documents: StoredDoc[]
}

/* Copies kept in Nerve at each hand-off (server/content-desk/store.ts). */
export type DocKind = 'raw_report' | 'report_note' | 'blog_draft' | 'blog_reviewed' | 'blog_final' | 'other'
export const DOC_KIND_LABEL: Record<DocKind, string> = {
  raw_report: 'Raw report', report_note: "Reporter's note", blog_draft: 'Blog draft',
  blog_reviewed: 'Reviewed blog', blog_final: 'Published blog', other: 'Linked file',
}
export type DocStatus = 'pending' | 'stored' | 'failed' | 'link'
export interface StoredDoc {
  id: number; lead_id: string | null; report_id: string | null; blog_id: string | null; archive_id: number | null; activity_id: number | null
  kind: DocKind; label: string; version: number; title: string
  source_url: string | null; source_mime: string | null; source_modified_at: string | null
  mime: string | null; size: number | null; has_text: boolean
  status: DocStatus; note: string | null; attempts: number
  created_at: string; captured_at: string | null; created_by_name: string | null
}

/* Past work: the old tracker sheet (server/content-desk/archive-rules.ts). */
export type ArchiveRole = 'topic' | 'raw' | 'draft' | 'photos' | 'live' | 'status' | 'medium' | 'other'
export const ARCHIVE_ROLE_LABEL: Record<ArchiveRole, string> = {
  topic: 'Topic', raw: 'Raw report', draft: 'Blog draft', photos: 'Photos', live: 'Live blog', status: 'Status', medium: 'Medium', other: 'Other',
}
export interface ArchiveCell { role: ArchiveRole; label: string; text: string; url: string | null; by: string | null; row: number }
export interface ArchiveEntryPreview { key: string; tab: string; row: number; topic: string; status: string; cells: ArchiveCell[]; rows: number }
export interface ArchiveRow {
  id: number; tab: string; row_no: number; topic: string; status: string; cells: ArchiveCell[]
  raw_url: string | null; live_url: string | null; live_text: string | null; medium_url: string | null; photos_url: string | null
  writers: string[]; import_id: number | null; updated_at: string; copies: Record<DocStatus, number>
}
export interface ArchiveImport {
  id: number; source: 'file' | 'google'; name: string; sheet_url: string | null; status: 'preview' | 'imported' | 'undone'
  tabs: string[]; added: number; updated: number; copies: boolean; created_at: string; imported_at: string | null
  created_by_name: string | null; has_file: boolean; entries?: number
}
export interface ArchiveTabPreview {
  tab: string; header_row: number | null; skipped: number; entries: number; rows: number; links: number; google_files: number
  columns: { index: number; header: string; role: ArchiveRole; by: string | null }[]
  sample: ArchiveEntryPreview[]
}
export interface ArchivePage {
  rows: ArchiveRow[]; total: number; page: number; per: number
  tabs: { tab: string; n: number }[]; writers: string[]
  copies: Record<DocStatus, number>; imports: ArchiveImport[]; can_import: boolean
}
export type BoardStage = 'unassigned' | 'reporting' | 'lead_review' | 'admin' | 'blog_review' | 'publisher' | 'live' | 'dropped'
export const BOARD_STAGES: BoardStage[] = ['unassigned', 'reporting', 'lead_review', 'admin', 'blog_review', 'publisher', 'live', 'dropped']
export const BOARD_STAGE_LABEL: Record<BoardStage, string> = {
  unassigned: 'Not assigned', reporting: 'With reporter', lead_review: 'With Content Lead', admin: 'With Content Admin',
  blog_review: 'Blog review', publisher: 'With publisher', live: 'Live', dropped: 'Dropped',
}
export const BOARD_STAGE_TONE: Record<BoardStage, string> = {
  unassigned: 'bg-amber-100 text-amber-800',
  reporting: 'bg-sky-100 text-sky-800',
  lead_review: 'bg-violet-100 text-violet-700',
  admin: 'bg-blue-100 text-blue-700',
  blog_review: 'bg-fuchsia-100 text-fuchsia-700',
  publisher: 'bg-orange-100 text-orange-800',
  live: 'bg-emerald-100 text-emerald-700',
  dropped: 'bg-muted text-muted-foreground',
}
export type BoardColumn = 'date' | 'topic' | 'stage' | 'reporter' | 'due' | 'report' | 'lead_review' | 'photos' | 'blog' | 'blog_review' | 'publish' | 'row'
export interface BoardRow {
  key: string; lead_id: string; report_id: string | null; blog_id: string | null; continuation: boolean
  lead: { title: string; domain: string; venue: string; starts_at: string; priority: Priority; status: LeadStatus; source: LeadSource; by: string | null; series: string | null }
  report: {
    id: string; author_id: string; author_name: string; role: AssignmentRole; status: ReportStatus; headline: string
    due_at: string; submitted_at: string | null; first_submitted_at: string | null; doc_url: string; file_name: string | null
    reviewer_id: string | null; reviewer_name: string | null; sent_back_count: number; approved_at: string | null
    photo_count: number; no_photos: boolean; photo_folder_url: string | null; sent_at: string | null; late: boolean
  } | null
  blog: {
    id: string; title: string; doc_url: string; status: BlogStatus; writer_name: string | null; reviewer_name: string | null
    publisher_name: string | null; submitted_at: string | null; reviewed_at: string | null; published_at: string | null
    live_url: string; medium_url: string
  } | null
  stage: BoardStage; owner: string; owner_id: string | null; since: string | null
}
export interface BoardComment {
  id: number; lead_id: string; row_key: string; column_key: BoardColumn; body: string
  author_id: string | null; author_name: string | null; created_at: string; resolved_at: string | null; resolved_by_name: string | null
}

export interface MemberRoles extends DeskPerson { blog_reviewer: boolean; publisher: boolean }

export interface Photo { id: string; report_id: string; name: string; mime: string; size: number | null; credit: string; uploaded_by_name: string | null; created_at: string }
export interface ActivityItem { id: number; action: string; detail: Record<string, unknown>; at: string; actor_name: string | null; report_id: string | null }
export interface Series { id: string; name: string; domain: string; starts_on: string | null; ends_on: string | null; hold_reports: boolean; released: boolean; submitted: number; total: number; complete: boolean }
export interface Clash { with: { lead_id: string; title: string; domain: string; starts_at: string; ends_at: string | null }; overlap: boolean; otherDomain: boolean }
export interface DeskNotification { id: number; kind: string; title: string; body: string; link: string; read_at: string | null; created_at: string }
export interface PersonStats {
  name: string; user_id: string; assigned: number; submitted: number; on_time: number; late: number
  overdue_open: number; sent_back: number; on_time_rate: number | null; avg_hours_to_submit: number | null
}
export interface DeskSummary {
  pipeline: Record<BoardStage, number>
  published: Blog[]
  counts: { new_leads: number; sessions_today: number; due_24h: number; overdue: number; to_review: number; approved: number; sent_7d: number }
  today: Lead[]; upcoming: Lead[]; to_assign: Lead[]; overdue: Report[]
  clashes: Array<{ user_name: string; day: string; items: string[]; overlap: boolean }>
}
export interface GoogleStatus {
  client: 'env' | 'app' | 'none'; client_id: string | null; redirect_uri: string; connected: boolean
  account_email: string | null; expected_email: string | null
  folder: { id: string; name: string | null; url: string } | null
  sheet: { id: string; title: string | null; tab: string | null; url: string } | null
  connected_at: string | null; connected_by_name: string | null
}

// ── Calls ──────────────────────────────────────────────────────────────────

const D = '/content-desk'
export const desk = {
  me: () => call<DeskMe>(`${D}/me`),
  people: () => call<{ people: DeskPerson[] }>(`${D}/people`).then(r => r.people),
  summary: () => call<DeskSummary>(`${D}/summary`),
  stats: (days = 30) => call<{ days: number; people: PersonStats[] }>(`${D}/stats?days=${days}`),

  leads: (q: { from?: string; to?: string; status?: string } = {}) =>
    call<{ leads: Lead[] }>(`${D}/leads?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`).then(r => r.leads),
  lead: (id: string) => call<{ lead: Lead; activity: ActivityItem[] }>(`${D}/leads/${encodeURIComponent(id)}`),
  createLead: (l: LeadInput) => post<{ lead: Lead }>(`${D}/leads`, l).then(r => r.lead),
  updateLead: (id: string, p: Partial<LeadInput & { status: LeadStatus; drop_reason: string }>) =>
    patch<{ lead: Lead }>(`${D}/leads/${encodeURIComponent(id)}`, p).then(r => r.lead),
  leadLink: () => call<{ lead_link: string }>(`${D}/lead-link`).then(r => r.lead_link),
  emailLeadLink: (emails: string[], note: string) => post<{ sent: string[]; failed: string[] }>(`${D}/lead-link/email`, { emails, note }),
  tellContact: (leadId: string) => post<{ lead: Lead }>(`${D}/leads/${encodeURIComponent(leadId)}/tell-contact`).then(r => r.lead),
  deleteLead: (id: string) => call(`${D}/leads/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clashes: (leadId: string, userId: string, slotStart?: string | null, slotEnd?: string | null) =>
    call<{ clashes: Clash[] }>(`${D}/clashes?${new URLSearchParams({ lead_id: leadId, user_id: userId, ...(slotStart ? { slot_start: slotStart } : {}), ...(slotEnd ? { slot_end: slotEnd } : {}) })}`).then(r => r.clashes),
  assign: (leadId: string, a: { user_id: string; role: AssignmentRole; slot_start: string | null; slot_end: string | null; note: string }) =>
    post<{ lead: Lead; due_at: string }>(`${D}/leads/${encodeURIComponent(leadId)}/assignments`, a),
  unassign: (id: string) => call<{ lead: Lead }>(`${D}/assignments/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(r => r.lead),

  series: () => call<{ series: Series[] }>(`${D}/series`).then(r => r.series),
  createSeries: (s: { name: string; domain: string; starts_on: string | null; ends_on: string | null; hold_reports: boolean }) =>
    post<{ series: Series }>(`${D}/series`, s).then(r => r.series),
  updateSeries: (id: string, p: Partial<Pick<Series, 'name' | 'hold_reports' | 'released'>>) => patch(`${D}/series/${encodeURIComponent(id)}`, p),

  myReports: () => call<{ queue: Report[]; reports: Report[] }>(`${D}/reports?scope=mine`),
  reviewQueue: () => call<{ ready: Report[]; waiting: Report[]; outstanding: Report[]; series: Array<{ id: string; name?: string; submitted: number; total: number }> }>(`${D}/reports?scope=review`),
  approvedReports: () => call<{ reports: Report[] }>(`${D}/reports?scope=photos`).then(r => r.reports),
  sentReports: () => call<{ reports: Report[] }>(`${D}/reports?scope=sent`).then(r => r.reports),
  report: (id: string) => call<{ report: Report; photos: Photo[]; activity: ActivityItem[]; hold: { held: boolean; submitted: number; total: number } }>(`${D}/reports/${encodeURIComponent(id)}`),
  saveReport: (id: string, t: { headline: string; body: string; people: Person[]; links: string[]; doc_url: string; version: number }) =>
    put<{ report: Report }>(`${D}/reports/${encodeURIComponent(id)}`, t).then(r => r.report),
  uploadReportFile: (id: string, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return call<{ report: Report }>(`${D}/reports/${encodeURIComponent(id)}/file`, { method: 'POST', body: form }).then(r => r.report)
  },
  removeReportFile: (id: string) => call<{ report: Report }>(`${D}/reports/${encodeURIComponent(id)}/file`, { method: 'DELETE' }).then(r => r.report),
  reportFileUrl: (id: string) => `${API}${D}/reports/${encodeURIComponent(id)}/file`,
  submit: (id: string) => post<{ report: Report; hold: { held: boolean; submitted: number; total: number } }>(`${D}/reports/${encodeURIComponent(id)}/submit`),
  startReview: (id: string) => post<{ report: Report }>(`${D}/reports/${encodeURIComponent(id)}/review`).then(r => r.report),
  approve: (id: string, checklist: Partial<ReviewChecklist>) => post<{ report: Report }>(`${D}/reports/${encodeURIComponent(id)}/approve`, { checklist }).then(r => r.report),
  sendBack: (id: string, note: string) => post<{ report: Report }>(`${D}/reports/${encodeURIComponent(id)}/send-back`, { note }).then(r => r.report),
  noPhotos: (id: string, value: boolean) => post<{ report: Report }>(`${D}/reports/${encodeURIComponent(id)}/no-photos`, { value }).then(r => r.report),
  uploadPhotos: (id: string, files: File[], credit: string) => {
    const form = new FormData()
    files.forEach(f => form.append('photos', f))
    form.append('credit', credit)
    return call<{ photos: Photo[]; report: Report }>(`${D}/reports/${encodeURIComponent(id)}/photos`, { method: 'POST', body: form })
  },
  deletePhoto: (id: string) => call<{ photos: Photo[] }>(`${D}/photos/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(r => r.photos),
  photoUrl: (id: string) => `${API}${D}/photos/${encodeURIComponent(id)}/raw`,
  trackerRow: (id: string) => call<{ row: string[] }>(`${D}/reports/${encodeURIComponent(id)}/tracker-row`).then(r => r.row),
  send: (id: string, manual = false) => post<{ report: Report }>(`${D}/reports/${encodeURIComponent(id)}/send`, { manual }).then(r => r.report),

  blogs: () => call<{ blogs: Blog[]; ready: Report[]; reviewers: DeskPerson[] }>(`${D}/blogs`),
  blog: (id: string) => call<{ blog: Blog; documents: StoredDoc[] }>(`${D}/blogs/${encodeURIComponent(id)}`).then(r => r.blog),
  blogWithCopies: (id: string) => call<{ blog: Blog; documents: StoredDoc[]; ask_ai: AskAiState | null }>(`${D}/blogs/${encodeURIComponent(id)}`),
  addToAskAi: (id: string) => post<{ ask_ai: AskAiState | null }>(`${D}/blogs/${encodeURIComponent(id)}/ask-ai`).then(r => r.ask_ai),
  blogsFor: (reportId: string) => call<{ blogs: Blog[] }>(`${D}/blogs?report_id=${encodeURIComponent(reportId)}`).then(r => r.blogs),
  createBlog: (b: { report_id: string; title: string; doc_url: string; reviewer_id: string | null }) => post<{ blog: Blog }>(`${D}/blogs`, b).then(r => r.blog),
  updateBlog: (id: string, p: Partial<Pick<Blog, 'title' | 'doc_url' | 'reviewer_id' | 'live_url' | 'medium_url'>> & { version: number }) =>
    patch<{ blog: Blog }>(`${D}/blogs/${encodeURIComponent(id)}`, p).then(r => r.blog),
  deleteBlog: (id: string) => call(`${D}/blogs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  submitBlog: (id: string) => post<{ blog: Blog }>(`${D}/blogs/${encodeURIComponent(id)}/submit`).then(r => r.blog),
  passBlog: (id: string) => post<{ blog: Blog }>(`${D}/blogs/${encodeURIComponent(id)}/pass`).then(r => r.blog),
  leadHistory: (id: string) => call<TopicHistory>(`${D}/leads/${encodeURIComponent(id)}/history`),
  docUrl: (id: number, what: 'file' | 'text' = 'file') => `${API}${D}/documents/${id}/${what}`,
  retryDoc: (id: number) => post<{ document: StoredDoc }>(`${D}/documents/${id}/retry`).then(r => r.document),

  archive: (q: { q?: string; tab?: string; writer?: string; live?: 'yes' | 'no' | ''; page?: number }) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v))
    return call<ArchivePage>(`${D}/archive?${p}`)
  },
  archiveEntry: (id: number) => call<{ entry: ArchiveRow; documents: StoredDoc[] }>(`${D}/archive/${id}`),
  previewArchiveFile: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return call<{ import_id: number; name: string; source: 'file'; tabs: ArchiveTabPreview[] }>(`${D}/archive/preview`, { method: 'POST', body: form })
  },
  previewArchiveSheet: (sheet_url: string) =>
    post<{ import_id: number; name: string; source: 'google'; tabs: ArchiveTabPreview[] }>(`${D}/archive/preview`, { sheet_url }),
  commitArchive: (id: number, tabs: string[], copies: boolean) =>
    post<{ added: number; updated: number; queued: number }>(`${D}/archive/imports/${id}/commit`, { tabs, copies }),
  undoArchive: (id: number) => call<{ removed: number }>(`${D}/archive/imports/${id}`, { method: 'DELETE' }),
  archiveFileUrl: (id: number) => `${API}${D}/archive/imports/${id}/file`,
  archiveCopies: () => post<{ queued: number; copies: Record<DocStatus, number> }>(`${D}/archive/copies`),
  approveBlog: (id: string) => post<{ blog: Blog }>(`${D}/blogs/${encodeURIComponent(id)}/approve`).then(r => r.blog),
  sendBackBlog: (id: string, note: string) => post<{ blog: Blog }>(`${D}/blogs/${encodeURIComponent(id)}/send-back`, { note }).then(r => r.blog),
  publishBlog: (id: string, live_url: string, medium_url: string) => post<{ blog: Blog }>(`${D}/blogs/${encodeURIComponent(id)}/publish`, { live_url, medium_url }).then(r => r.blog),

  board: (days: number) => call<{ days: number; rows: BoardRow[]; counts: Record<BoardStage, number>; comments: BoardComment[]; at: string }>(`${D}/board?days=${days}`),
  addComment: (c: { lead_id: string; row_key: string; column_key: BoardColumn; body: string; notify: boolean }) =>
    post<{ comment: BoardComment }>(`${D}/board/comments`, c).then(r => r.comment),
  resolveComment: (id: number, resolved: boolean) => patch<{ comment: BoardComment }>(`${D}/board/comments/${id}`, { resolved }).then(r => r.comment),
  deleteComment: (id: number) => call(`${D}/board/comments/${id}`, { method: 'DELETE' }),

  notifications: () => call<{ items: DeskNotification[]; unread: number }>(`${D}/notifications`),
  readNotifications: (ids: number[] | 'all') => post<{ items: DeskNotification[]; unread: number }>(`${D}/notifications/read`, { ids }),

  settings: () => call<{ report_hours: number; lead_link: string; google: GoogleStatus; lead_permissions: DeskPermissions }>(`${D}/settings`),
  saveLeadPermissions: (p: Partial<DeskPermissions>) => put<{ lead_permissions: DeskPermissions }>(`${D}/settings/lead-permissions`, p).then(r => r.lead_permissions),
  saveSettings: (report_hours: number) => put<{ report_hours: number }>(`${D}/settings`, { report_hours }),
  memberRoles: () => call<{ members: MemberRoles[] }>(`${D}/settings/member-roles`).then(r => r.members),
  setMemberRoles: (userId: string, p: Partial<Pick<MemberRoles, 'blog_reviewer' | 'publisher'>>) =>
    put<{ members: MemberRoles[] }>(`${D}/settings/member-roles/${encodeURIComponent(userId)}`, p).then(r => r.members),
  rotateLeadLink: () => post<{ lead_link: string }>(`${D}/settings/lead-link/rotate`).then(r => r.lead_link),
  google: {
    saveClient: (client_id: string, client_secret: string) => put<{ google: GoogleStatus }>(`${D}/google/client`, { client_id, client_secret }).then(r => r.google),
    expected: (email: string) => put<{ google: GoogleStatus }>(`${D}/google/expected`, { email }).then(r => r.google),
    connectUrl: () => call<{ url: string }>(`${D}/google/connect`).then(r => r.url),
    folder: (link: string) => put<{ google: GoogleStatus }>(`${D}/google/folder`, { link }).then(r => r.google),
    sheet: (link: string, tab: string) => put<{ google: GoogleStatus }>(`${D}/google/sheet`, { link, tab }).then(r => r.google),
    disconnect: () => post<{ google: GoogleStatus }>(`${D}/google/disconnect`).then(r => r.google),
  },
}

export const publicLeads = {
  check: (token: string) => call<{ ok: true; domains: string[] }>(`/v1/public/content-leads/${encodeURIComponent(token)}`),
  submit: (token: string, b: Record<string, unknown>) => post<{ ok: true }>(`/v1/public/content-leads/${encodeURIComponent(token)}`, b),
}

// ── Display helpers ────────────────────────────────────────────────────────

const IST = 'Asia/Kolkata'
export function fmtWhen(d: string | Date | null | undefined): string {
  if (!d) return '—'
  return new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(d))
}
export function fmtTime(d: string | Date | null | undefined): string {
  if (!d) return ''
  return new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(d))
}
export function fmtDay(d: string | Date): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d))
}
export function istDay(d: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d))
}

export type DeadlineState = 'done' | 'ok' | 'soon' | 'urgent' | 'overdue'
const HOUR = 3_600_000
export function deadlineState(dueAt: string, now: Date, submitted: boolean): DeadlineState {
  if (submitted) return 'done'
  const left = new Date(dueAt).getTime() - now.getTime()
  if (left < 0) return 'overdue'
  if (left < 6 * HOUR) return 'urgent'
  if (left < 24 * HOUR) return 'soon'
  return 'ok'
}
/** "due in 5 h", "due in 2 d", "3 h overdue". */
export function deadlineText(dueAt: string, now: Date): string {
  const ms = new Date(dueAt).getTime() - now.getTime()
  const abs = Math.abs(ms)
  const span = abs < HOUR ? `${Math.max(1, Math.round(abs / 60_000))} min` : abs < 48 * HOUR ? `${Math.round(abs / HOUR)} h` : `${Math.round(abs / (24 * HOUR))} d`
  return ms >= 0 ? `due in ${span}` : `${span} overdue`
}
export const DEADLINE_TONE: Record<DeadlineState, string> = {
  done: 'bg-emerald-100 text-emerald-700',
  ok: 'bg-muted text-muted-foreground',
  soon: 'bg-amber-100 text-amber-800',
  urgent: 'bg-orange-100 text-orange-700',
  overdue: 'bg-rose-100 text-rose-700',
}

/** A datetime-local input value (IST wall clock) ↔ ISO. The team plans in IST. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date(iso)).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a }, {})
  return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`
}
export function fromLocalInput(v: string): string | null {
  if (!v) return null
  const d = new Date(`${v}:00+05:30`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

// ── Paste from WhatsApp ────────────────────────────────────────────────────

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
  jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
}

const DOMAIN_WORDS: Array<[Domain, RegExp]> = [
  ['Placement', /\b(placement|placed|package|lpa|ctc|recruit|job offer|campus drive)\b/i],
  ['MoU', /\b(mou|memorandum|tie[- ]?up)\b/i],
  ['Internship', /\b(intern(ship)?s?)\b/i],
  ['Field visit', /\b(field visit|industrial visit|site visit|study tour|excursion)\b/i],
  ['Research', /\b(research|paper|journal|patent|publication|ncirr|conference|symposium)\b/i],
  ['Innovation', /\b(innovation|start[- ]?up|hackathon|incubat|prototype)\b/i],
  ['Achievement', /\b(award|won|winner|achievement|medal|rank|felicitat|honou?r)\b/i],
  ['Session / lecture', /\b(session|lecture|talk|seminar|webinar|workshop|guest|expert|orientation|moot)\b/i],
  ['Event', /\b(fest|festival|event|celebration|competition|ceremony|day)\b/i],
]

export interface ParsedLead {
  title: string; details: string; domain: Domain; venue: string
  starts_at: string | null; ends_at: string | null
}

/** Minutes past midnight from "10", "10:30", "10.30 am", "4 pm". */
function clock(h: string, m: string | undefined, ap: string | undefined, fallbackAp?: string): number | null {
  let hh = Number(h); const mm = Number(m ?? 0)
  if (!Number.isFinite(hh) || hh > 23 || mm > 59) return null
  const ampm = (ap ?? fallbackAp ?? '').toLowerCase()
  if (ampm.startsWith('p') && hh < 12) hh += 12
  if (ampm.startsWith('a') && hh === 12) hh = 0
  // "2 to 4" with no am/pm in a working day means the afternoon.
  if (!ampm && hh >= 1 && hh <= 7) hh += 12
  return hh * 60 + mm
}

/**
 * Pulls a lead out of a forwarded WhatsApp message: the first line is the
 * title; a date ("12th Dec", "12/12/2026", "tomorrow"), a time or a range
 * ("10 am – 12 pm"), a venue ("📍 …", "Venue: …"), and a domain guessed from
 * its words. Everything stays editable — this only saves the typing.
 */
export function parseWhatsAppLead(text: string, now: Date = new Date()): ParsedLead {
  const clean = text.replace(/\r/g, '').replace(/[*_~`]/g, '')
  const lines = clean.split('\n').map(l => l.trim()).filter(Boolean)
  const strip = (l: string) => l.replace(/^[^\p{L}\p{N}]+/u, '').trim()
  const isMeta = (l: string) => /^(date|time|venue|day|when|where|timing|📅|⏰|🕙|📍)/iu.test(l) || /\b\d{1,2}[:.]\d{2}\b/.test(l)
  const titleLine = lines.find(l => !isMeta(l) && strip(l).length >= 4) ?? lines[0] ?? ''
  const title = strip(titleLine).replace(/^(title|event|topic)\s*[:\-–]\s*/i, '').slice(0, 200)

  // Date
  const ist = new Date(now.getTime() + 5.5 * HOUR)
  let y = ist.getUTCFullYear(), mo = ist.getUTCMonth(), d = ist.getUTCDate()
  let haveDate = false
  const lower = clean.toLowerCase()
  let m: RegExpMatchArray | null
  if ((m = lower.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s\-.,]*(?:of\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b[\s,.-]*(\d{4}|'\d{2})?/))) {
    // A year after the month is four digits or '26 — a bare "10" there is the start time.
    d = Number(m[1]); mo = MONTHS[m[2]]; if (m[3]) y = m[3].startsWith("'") ? 2000 + Number(m[3].slice(1)) : Number(m[3]); haveDate = true
  } else if ((m = lower.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b[\s,]*(\d{4})?/))) {
    mo = MONTHS[m[1]]; d = Number(m[2]); if (m[3]) y = Number(m[3]); haveDate = true
  } else if ((m = lower.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/))) {
    d = Number(m[1]); mo = Number(m[2]) - 1; y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]); haveDate = true
  } else if (/\btomorrow\b/.test(lower)) {
    const t = new Date(Date.UTC(y, mo, d + 1)); y = t.getUTCFullYear(); mo = t.getUTCMonth(); d = t.getUTCDate(); haveDate = true
  } else if (/\btoday\b/.test(lower)) {
    haveDate = true
  }
  // A date with no year that has already passed this year means next year.
  if (haveDate && !/\d{4}/.test(lower) && Date.UTC(y, mo, d) < Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 86_400_000) y += 1

  // Time or range
  let startMin: number | null = null, endMin: number | null = null
  const T = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?`
  if ((m = lower.match(new RegExp(`${T}\\s*(?:-|–|—|to|till|until)\\s*${T}`)))) {
    endMin = clock(m[4], m[5], m[6])
    startMin = clock(m[1], m[2], m[3], m[6] ?? undefined)
    if (startMin != null && endMin != null && startMin > endMin && !m[3]) startMin -= 12 * 60
  } else if ((m = lower.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)/)) || (m = lower.match(/\b(\d{1,2})[:.](\d{2})\b/))) {
    startMin = clock(m[1], m[2], m[3])
  }

  const toIso = (min: number) => new Date(Date.UTC(y, mo, d, 0, min) - 5.5 * HOUR).toISOString()
  const starts_at = haveDate || startMin != null ? toIso(startMin ?? 10 * 60) : null
  const ends_at = starts_at && endMin != null ? toIso(endMin) : null

  // Venue
  let venue = ''
  const vLine = lines.find(l => /^(📍|venue|where|place|location)/iu.test(l))
  if (vLine) venue = vLine.replace(/^(📍\s*)?(venue|where|place|location)?\s*[:\-–]?\s*/iu, '').trim()
  else if ((m = clean.match(/\b(?:at|in)\s+((?:the\s+)?[A-Z][\w&.,' -]{3,80}?(?:hall|auditorium|room|lab|block|building|campus|centre|center|ground|amphitheatre))/))) venue = m[1].trim()

  const domain = DOMAIN_WORDS.find(([, re]) => re.test(clean))?.[0] ?? 'Other'
  return { title, details: text.trim().slice(0, 5000), domain, venue: venue.slice(0, 200), starts_at, ends_at }
}
