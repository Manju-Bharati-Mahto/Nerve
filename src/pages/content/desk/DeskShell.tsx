import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { Bell, X, Loader2 } from 'lucide-react'
import {
  desk, deadlineState, deadlineText, fmtWhen, DEADLINE_TONE, PRIORITY_LABEL, STATUS_LABEL, STATUS_TONE,
  DESK_ROLE_LABEL, type DeskMe, type DeskNotification, type DeskUser, type Priority, type ReportStatus,
} from '@/lib/content-desk'

// ── Who is looking (fetched once per page load) ────────────────────────────

let meCache: Promise<DeskMe> | null = null
export function useDeskMe(): { me: DeskMe | null; error: string | null } {
  const [me, setMe] = useState<DeskMe | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    meCache ??= desk.me().catch(e => { meCache = null; throw e })
    meCache.then(setMe).catch(e => setError(e instanceof Error ? e.message : 'Could not open the Content Desk.'))
  }, [])
  return { me, error }
}
export function refreshDeskMe() { meCache = null }

/** Ticks once a minute so countdowns stay true without a reload. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t) }, [])
  return now
}

// ── The frame every desk page sits in ──────────────────────────────────────

const TABS: Array<{ to: string; label: string; show?: (u: DeskUser) => boolean }> = [
  { to: '/content/desk', label: 'Desk', show: u => u.can.board },
  { to: '/content/desk/board', label: 'Live board', show: u => u.can.board },
  { to: '/content/desk/leads', label: 'Leads' },
  { to: '/content/desk/my-work', label: 'My work' },
  { to: '/content/desk/review', label: 'Review', show: u => u.can.review || u.can.approve },
  { to: '/content/desk/tracker', label: 'Photos & tracker', show: u => u.can.tracker },
  { to: '/content/desk/blogs', label: 'Blogs', show: u => u.blogs.write || u.blogs.review || u.blogs.publish },
  { to: '/content/desk/archive', label: 'Past work', show: u => u.manager },
  { to: '/content/desk/settings', label: 'Settings', show: u => u.can.settings || u.desk_role === 'content_admin' },
]

export function DeskFrame({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  const { me, error } = useDeskMe()
  if (error) return <div className="hub-card text-sm text-rose-600">{error}</div>
  return (
    <div className="animate-fade-in space-y-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-widest text-muted-foreground">Content Desk{me && <> · {DESK_ROLE_LABEL[me.user.desk_role]}</>}</p>
          <h1 className="text-xl font-serif text-foreground">{title}</h1>
          {subtitle && <p className="text-sm text-muted-foreground mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {actions}
          <NotificationBell />
        </div>
      </div>
      <nav className="flex gap-1 overflow-x-auto border-b border-border -mb-1" aria-label="Content Desk">
        {TABS.filter(t => !t.show || (me && t.show(me.user))).map(t => (
          <NavLink key={t.to} to={t.to} end
            className={({ isActive }) => `text-sm px-3 py-2 border-b-2 whitespace-nowrap transition-colors ${
              isActive ? 'border-blue-600 text-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      {me ? children : <p className="text-sm text-muted-foreground inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>}
    </div>
  )
}

// ── Notifications ──────────────────────────────────────────────────────────

function NotificationBell() {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<{ items: DeskNotification[]; unread: number }>({ items: [], unread: 0 })
  const navigate = useNavigate()
  const box = useRef<HTMLDivElement>(null)
  const load = useCallback(() => { desk.notifications().then(setData).catch(() => undefined) }, [])
  useEffect(() => {
    load()
    const t = setInterval(load, 60_000)
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus) }
  }, [load])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  async function openItem(n: DeskNotification) {
    setOpen(false)
    if (!n.read_at) desk.readNotifications([n.id]).then(setData).catch(() => undefined)
    if (n.link) navigate(n.link)
  }

  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-label={`Notifications${data.unread ? `, ${data.unread} unread` : ''}`}
        className="relative p-2 rounded-lg border border-border bg-card hover:bg-accent">
        <Bell className="w-4 h-4 text-muted-foreground" />
        {data.unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-[#fff] text-[10px] font-semibold flex items-center justify-center">
            {data.unread > 99 ? '99+' : data.unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-[min(92vw,380px)] max-h-[70vh] overflow-y-auto rounded-xl border border-border bg-card shadow-xl z-40">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border sticky top-0 bg-card">
            <span className="text-sm font-medium text-foreground">Notifications</span>
            {data.unread > 0 && (
              <button type="button" className="text-xs text-blue-600 hover:underline" onClick={() => desk.readNotifications('all').then(setData)}>
                Mark all read
              </button>
            )}
          </div>
          {data.items.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">Nothing yet. You'll hear here when you're assigned, a report is due, or something needs you.</p>
          ) : data.items.map(n => (
            <button key={n.id} type="button" onClick={() => openItem(n)}
              className={`w-full text-left px-3 py-2.5 border-b border-border last:border-0 hover:bg-accent/60 ${n.read_at ? '' : 'bg-blue-50/60 dark:bg-blue-950/20'}`}>
              <div className="text-sm text-foreground font-medium leading-snug">{n.title}</div>
              {n.body && <div className="text-xs text-muted-foreground mt-0.5 whitespace-pre-line line-clamp-3">{n.body}</div>}
              <div className="text-[11px] text-muted-foreground mt-1">{fmtWhen(n.created_at)}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Small pieces ───────────────────────────────────────────────────────────

export function StatusBadge({ status }: { status: ReportStatus }) {
  return <span className={`hub-badge ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</span>
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  if (priority === 2) return null
  return <span className={`hub-badge ${priority === 1 ? 'bg-rose-100 text-rose-700' : 'bg-muted text-muted-foreground'}`}>{PRIORITY_LABEL[priority]} priority</span>
}

export function DeadlineChip({ dueAt, submitted, now }: { dueAt: string; submitted: boolean; now: Date }) {
  const st = deadlineState(dueAt, now, submitted)
  return (
    <span className={`hub-badge ${DEADLINE_TONE[st]}`} title={`Due ${fmtWhen(dueAt)}`}>
      {st === 'done' ? 'Submitted' : deadlineText(dueAt, now)}
    </span>
  )
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 !m-0 bg-black/50 flex items-center justify-center p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`bg-card rounded-xl border border-border w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} max-h-[90vh] flex flex-col`}>
        <div className="flex items-center justify-between p-4 border-b border-border">
          <h2 className="text-base font-serif text-foreground">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded-lg hover:bg-accent text-muted-foreground">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-3">{children}</div>
        {footer && <div className="p-4 border-t border-border flex justify-end gap-2 flex-wrap">{footer}</div>}
      </div>
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="hub-card text-center py-10 text-sm text-muted-foreground">{children}</div>
}

export function ErrorLine({ error }: { error: string | null }) {
  return error ? <p className="text-xs text-rose-600" role="alert">{error}</p> : null
}

export const btn = {
  primary: 'text-sm px-3 py-2 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 inline-flex items-center gap-1.5',
  secondary: 'text-sm px-3 py-2 rounded-lg border border-border bg-card hover:bg-accent disabled:opacity-50 inline-flex items-center gap-1.5',
  danger: 'text-sm px-3 py-2 rounded-lg bg-rose-600 text-[#fff] hover:bg-rose-700 disabled:opacity-50 inline-flex items-center gap-1.5',
  small: 'text-xs px-2.5 py-1.5 rounded-lg border border-border bg-card hover:bg-accent disabled:opacity-50 inline-flex items-center gap-1',
}

export function ReportLink({ id, to, children }: { id: string; to: 'review' | 'my-work' | 'tracker'; children: ReactNode }) {
  return <Link to={`/content/desk/${to}?report=${id}`} className="hover:underline">{children}</Link>
}

/** Human words for an activity row. */
export function activityText(action: string, detail: Record<string, unknown>): string {
  switch (action) {
    case 'lead_created': return 'added the lead'
    case 'lead_updated': return 'updated the lead'
    case 'assigned': return `assigned ${detail.user_name ? String(detail.user_name) : 'someone'} (${String(detail.role ?? 'reporter')})`
    case 'unassigned': return 'removed someone from the lead'
    case 'submitted': return detail.late ? 'submitted the report (late)' : 'submitted the report'
    case 'resubmitted': return 'resubmitted the report'
    case 'review_started': return 'started reviewing'
    case 'approved': return detail.edited ? 'approved it, with corrections' : 'approved it'
    case 'sent_back': return `sent it back: “${String(detail.note ?? '')}”`
    case 'no_photos': return 'marked it as needing no photos'
    case 'photos_needed': return 'asked for photos again'
    case 'sent_to_tracker': return detail.manual ? 'marked it as added to the tracker' : 'sent it to the tracker'
    case 'file_attached': return `attached the PDF (${String(detail.name ?? '')})`
    case 'blog_started': return `started a blog: “${String(detail.title ?? '')}”`
    case 'blog_submitted': return `sent the blog “${String(detail.title ?? '')}” for review${detail.reviewer_name ? ` to ${String(detail.reviewer_name)}` : ''}`
    case 'blog_resubmitted': return `sent the blog “${String(detail.title ?? '')}” back for review`
    case 'blog_reviewed': return `reviewed the blog “${String(detail.title ?? '')}”`
    case 'blog_passed': return `passed the blog “${String(detail.title ?? '')}” to the publisher${detail.skipped_review ? ' without review' : ''}`
    case 'blog_sent_back': return `returned the blog “${String(detail.title ?? '')}”: “${String(detail.note ?? '')}”`
    case 'board_comment': return 'commented on the board'
    case 'blog_removed': return `removed the blog “${String(detail.title ?? '')}”`
    case 'archive_imported': return `imported “${String(detail.name ?? 'the tracker')}” into Past work`
    case 'archive_undone': return `undid the import of “${String(detail.name ?? 'the tracker')}”`
    case 'blog_published': return `published the blog “${String(detail.title ?? '')}”`
    case 'lead_link_sent': return `emailed the lead form to ${Array.isArray(detail.to) ? detail.to.join(', ') : 'someone'}`
    case 'contact_told': {
      const who = String(detail.contact ?? 'the contact')
      if (detail.kind === 'withdrawn') return `emailed ${who} that nobody is attending after all`
      return `emailed ${who} ${detail.kind === 'update' ? 'the change of team or time' : 'who is attending'}`
    }
    case 'rag_imported': return `${detail.updated ? 'updated' : 'added'} the blog “${String(detail.title ?? '')}” in Ask AI`
    default: return action.replace(/_/g, ' ')
  }
}
