import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ExternalLink, FileText, Link2, MessageSquare, RefreshCw, Search, X, Check, RotateCcw, Trash2, FolderOpen, ChevronRight } from 'lucide-react'
import {
  desk, fmtTime, fmtWhen, BOARD_STAGES, BOARD_STAGE_LABEL, BOARD_STAGE_TONE, BLOG_STATUS_LABEL, ROLE_LABEL, STATUS_LABEL, STATUS_TONE,
  type BoardColumn, type BoardComment, type BoardRow, type BoardStage,
} from '@/lib/content-desk'
import { usePersistedState } from '@/hooks/usePersistedState'
import { TopicHistory } from './DeskHistory'
import { DeadlineChip, DeskFrame, Empty, ErrorLine, PriorityBadge, btn, useDeskMe, useNow } from './DeskShell'

type Board = Awaited<ReturnType<typeof desk.board>>

const POLL_MS = 20_000
const STUCK_MS = 2 * 86_400_000

const COLUMNS: Array<{ key: Exclude<BoardColumn, 'row'>; label: string; width: string; sticky?: string }> = [
  { key: 'date', label: 'Date', width: 'w-[92px] min-w-[92px]', sticky: 'left-0' },
  { key: 'topic', label: 'Topic', width: 'w-[240px] min-w-[240px]', sticky: 'left-[92px]' },
  { key: 'stage', label: 'Where it is', width: 'min-w-[170px]' },
  { key: 'reporter', label: 'Reporter', width: 'min-w-[130px]' },
  { key: 'due', label: 'Report due', width: 'min-w-[120px]' },
  { key: 'report', label: 'Report', width: 'min-w-[170px]' },
  { key: 'lead_review', label: 'Content Lead', width: 'min-w-[150px]' },
  { key: 'photos', label: 'Photos · tracker', width: 'min-w-[130px]' },
  { key: 'blog', label: 'Blog', width: 'min-w-[200px]' },
  { key: 'blog_review', label: 'Blog reviewer', width: 'min-w-[140px]' },
  { key: 'publish', label: 'Published', width: 'min-w-[170px]' },
]
const COLUMN_LABEL: Record<BoardColumn, string> = { ...Object.fromEntries(COLUMNS.map(c => [c.key, c.label])), row: 'Whole row' } as Record<BoardColumn, string>

const isStageFilter = (v: unknown): v is BoardStage | 'all' | 'open' =>
  v === 'all' || v === 'open' || (BOARD_STAGES as unknown[]).includes(v)

/** Where the work in a row is done — the page a click on its topic opens. */
function rowLink(r: BoardRow): string {
  if (!r.report_id) return `/content/desk/leads?lead=${r.lead_id}`
  if (r.blog_id) return `/content/desk/blogs?blog=${r.blog_id}`
  if (r.stage === 'admin') return `/content/desk/blogs?report=${r.report_id}`
  return `/content/desk/review?report=${r.report_id}`
}

/** "Thu 10 Dec", in IST — short enough for a sheet cell. */
const shortDay = (d: string | Date) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(d))

function since(iso: string | null, now: Date): string {
  if (!iso) return ''
  const h = Math.max(0, (now.getTime() - new Date(iso).getTime()) / 3_600_000)
  return h < 1 ? 'just now' : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`
}

export default function DeskBoard() {
  const { me } = useDeskMe()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Board | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [days, setDays] = usePersistedState<number>('content.desk.board.days', 60)
  const stageParam = params.get('stage')
  const [stage, setStage] = usePersistedState<BoardStage | 'all' | 'open'>('content.desk.board.stage', 'open', {
    override: stageParam && isStageFilter(stageParam) ? stageParam : null, isValid: isStageFilter,
  })
  const [q, setQ] = usePersistedState<string>('content.desk.board.q', '')
  const [person, setPerson] = usePersistedState<string>('content.desk.board.person', '')
  const [onlyComments, setOnlyComments] = usePersistedState<boolean>('content.desk.board.comments', false)
  const [onlyStuck, setOnlyStuck] = usePersistedState<boolean>('content.desk.board.stuck', false)
  const [cell, setCell] = useState<{ row: string; col: BoardColumn } | null>(() => params.get('row') ? { row: params.get('row')!, col: 'row' } : null)
  const [moved, setMoved] = useState<Set<string>>(new Set())
  const lastStages = useRef<Map<string, BoardStage> | null>(null)
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const b = await desk.board(days)
      // Rows that changed stage since the last look light up for a moment: the board is live.
      if (lastStages.current) {
        const changed = new Set(b.rows.filter(r => lastStages.current!.get(r.key) !== undefined && lastStages.current!.get(r.key) !== r.stage).map(r => r.key))
        if (changed.size) { setMoved(changed); setTimeout(() => setMoved(new Set()), 12_000) }
      }
      lastStages.current = new Map(b.rows.map(r => [r.key, r.stage]))
      setData(b); setError(null)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the board.') } finally { setLoading(false) }
  }, [days])

  useEffect(() => { lastStages.current = null; void load() }, [load])
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, POLL_MS)
    const s = setInterval(() => tick(x => x + 1), 5_000) // keeps "updated … ago" honest
    const onVis = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(t); clearInterval(s); document.removeEventListener('visibilitychange', onVis) }
  }, [load])

  // Scroll a linked row into view once it is on screen.
  useEffect(() => {
    const key = params.get('row')
    if (!key || !data) return
    document.getElementById(`row-${key}`)?.scrollIntoView({ block: 'center' })
  }, [data, params])

  const comments = data?.comments ?? []
  const openByCell = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of comments) if (!c.resolved_at) {
      m.set(`${c.row_key}|${c.column_key}`, (m.get(`${c.row_key}|${c.column_key}`) ?? 0) + 1)
      m.set(`${c.row_key}|*`, (m.get(`${c.row_key}|*`) ?? 0) + 1)
    }
    return m
  }, [comments])

  const people = useMemo(() => {
    const s = new Set<string>()
    for (const r of data?.rows ?? []) [r.report?.author_name, r.report?.reviewer_name, r.blog?.writer_name, r.blog?.reviewer_name, r.blog?.publisher_name]
      .forEach(n => n && s.add(n))
    return [...s].sort()
  }, [data])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (data?.rows ?? []).filter(r => {
      if (stage === 'open' && (r.stage === 'live' || r.stage === 'dropped')) return false
      if (stage !== 'all' && stage !== 'open' && r.stage !== stage) return false
      if (person && ![r.report?.author_name, r.report?.reviewer_name, r.blog?.writer_name, r.blog?.reviewer_name, r.blog?.publisher_name, r.owner].includes(person)) return false
      if (onlyComments && !openByCell.get(`${r.key}|*`)) return false
      if (onlyStuck && !(r.since && r.stage !== 'live' && r.stage !== 'dropped' && now.getTime() - new Date(r.since).getTime() > STUCK_MS)) return false
      if (needle) {
        const hay = [r.lead.title, r.lead.domain, r.lead.venue, r.report?.headline, r.report?.author_name, r.blog?.title, r.owner].join(' ').toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [data, stage, person, onlyComments, onlyStuck, q, openByCell, now])

  if (me && !me.user.can.board) {
    return <DeskFrame title="Live board"><Empty>The live board is with the Content Admin.</Empty></DeskFrame>
  }

  const selectedRow = cell ? data?.rows.find(r => r.key === cell.row) ?? null : null
  const open = (row: string, col: BoardColumn) => {
    setCell({ row, col })
    params.set('row', row); setParams(params, { replace: true })
  }
  const close = () => { setCell(null); params.delete('row'); setParams(params, { replace: true }) }
  const openCount = comments.filter(c => !c.resolved_at).length
  const counts = data?.counts
  const openTotal = counts ? BOARD_STAGES.filter(s => s !== 'live' && s !== 'dropped').reduce((n, s) => n + counts[s], 0) : 0

  return (
    <DeskFrame title="Live board" subtitle="Every lead, report and blog in one sheet: where it is, who it's waiting on, and since when. Click any cell to comment."
      actions={
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${error ? 'bg-rose-500' : 'bg-emerald-500'} ${loading ? 'animate-pulse' : ''}`} />
            {error ? 'Offline' : `Live · updated ${data ? since(data.at, new Date()) : '…'}${data && since(data.at, new Date()) !== 'just now' ? ' ago' : ''}`}
          </span>
          <button type="button" className={btn.small} onClick={() => void load()} disabled={loading} aria-label="Refresh now"><RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /></button>
        </div>
      }>
      <ErrorLine error={error} />

      {/* The pipeline, left to right. Each step filters the sheet. */}
      <div className="flex items-stretch gap-1 overflow-x-auto pb-1">
        <StageChip active={stage === 'open'} onClick={() => setStage('open')} label="Everything open" n={openTotal} tone="bg-foreground/10 text-foreground" />
        {BOARD_STAGES.filter(s => s !== 'dropped').map((s, i) => (
          <div key={s} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
            <StageChip active={stage === s} onClick={() => setStage(s)} label={BOARD_STAGE_LABEL[s]} n={counts?.[s]} tone={BOARD_STAGE_TONE[s]} />
          </div>
        ))}
        <StageChip active={stage === 'all'} onClick={() => setStage('all')} label="All rows" n={data?.rows.length} tone="bg-muted text-muted-foreground" />
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input className="hub-input !pl-8 !py-1.5 text-xs w-56" value={q} onChange={e => setQ(e.target.value)} placeholder="Search topic, person, blog…" />
        </div>
        <select className="hub-input !py-1.5 text-xs !w-auto" value={person} onChange={e => setPerson(e.target.value)}>
          <option value="">Everyone</option>
          {people.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <select className="hub-input !py-1.5 text-xs !w-auto" value={days} onChange={e => setDays(Number(e.target.value))}>
          {[30, 60, 120, 365].map(d => <option key={d} value={d}>Sessions in the last {d} days</option>)}
        </select>
        <Toggle on={onlyStuck} onClick={() => setOnlyStuck(!onlyStuck)}>Waiting over 2 days</Toggle>
        <Toggle on={onlyComments} onClick={() => setOnlyComments(!onlyComments)}><MessageSquare className="w-3 h-3" /> Open comments{openCount ? ` (${openCount})` : ''}</Toggle>
        <span className="text-[11px] text-muted-foreground ml-auto">{rows.length} of {data?.rows.length ?? 0} rows</span>
      </div>

      <div className={`grid gap-4 items-start ${selectedRow ? 'xl:grid-cols-[minmax(0,1fr)_360px]' : ''}`}>
        <div className="rounded-xl border border-border bg-card overflow-auto max-h-[calc(100vh-280px)] min-h-[300px]">
          {!data ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : rows.length === 0 ? <p className="p-6 text-sm text-muted-foreground text-center">Nothing matches these filters.</p> : (
            <table className="text-xs border-separate border-spacing-0 w-max min-w-full">
              <thead>
                <tr>
                  {COLUMNS.map(c => (
                    <th key={c.key} className={`${c.width} ${c.sticky ? `sticky ${c.sticky} z-30` : 'z-20'} sticky top-0 bg-muted text-left font-medium text-[10px] uppercase tracking-wider text-muted-foreground px-2 py-2 border-b border-r border-border`}>
                      {c.label}
                    </th>
                  ))}
                  <th className="sticky top-0 z-20 bg-muted text-left font-medium text-[10px] uppercase tracking-wider text-muted-foreground px-2 py-2 border-b border-border min-w-[64px]">Notes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const rowSelected = cell?.row === r.key
                  const flash = moved.has(r.key)
                  const base = flash ? 'bg-yellow-50 dark:bg-yellow-950/30' : rowSelected ? 'bg-blue-50/70 dark:bg-blue-950/30' : 'bg-card'
                  return (
                    <tr key={r.key} id={`row-${r.key}`} className="group">
                      {COLUMNS.map(c => {
                        const n = openByCell.get(`${r.key}|${c.key}`) ?? 0
                        const sel = rowSelected && cell?.col === c.key
                        return (
                          <td key={c.key} onClick={() => open(r.key, c.key)}
                            className={`${c.width} ${c.sticky ? `sticky ${c.sticky} z-10` : ''} ${base} group-hover:bg-accent/40 relative align-top px-2 py-1.5 border-b border-r border-border cursor-cell transition-colors ${sel ? 'outline outline-2 -outline-offset-2 outline-blue-500' : ''}`}>
                            {n > 0 && <span title={`${n} open comment${n > 1 ? 's' : ''}`} className="absolute top-0 right-0 w-0 h-0 border-t-[9px] border-l-[9px] border-t-amber-500 border-l-transparent" />}
                            <Cell row={r} col={c.key} now={now} />
                          </td>
                        )
                      })}
                      <td onClick={() => open(r.key, 'row')} className={`${base} group-hover:bg-accent/40 align-top px-2 py-1.5 border-b border-border cursor-pointer`}>
                        {(openByCell.get(`${r.key}|*`) ?? 0) > 0
                          ? <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium"><MessageSquare className="w-3 h-3" />{openByCell.get(`${r.key}|*`)}</span>
                          : <MessageSquare className="w-3 h-3 text-muted-foreground opacity-0 group-hover:opacity-100" />}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        {selectedRow && cell && (
          <CommentPanel key={selectedRow.key} row={selectedRow} col={cell.col} setCol={col => setCell({ row: selectedRow.key, col })}
            comments={comments.filter(c => c.row_key === selectedRow.key)} meId={me?.user.id ?? ''} isAdmin={me?.user.desk_role === 'content_admin'}
            onClose={close} onChanged={() => void load()} />
        )}
      </div>
    </DeskFrame>
  )
}

function StageChip({ label, n, tone, active, onClick }: { label: string; n: number | undefined; tone: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className={`shrink-0 rounded-lg px-2.5 py-1.5 text-left border transition-shadow ${active ? 'border-blue-500 ring-1 ring-blue-500' : 'border-border hover:shadow-sm'} bg-card`}>
      <span className={`block text-[10px] font-medium rounded px-1.5 py-0.5 w-fit ${tone}`}>{label}</span>
      <span className="block text-lg font-serif tabular-nums text-foreground leading-tight mt-0.5">{n ?? '–'}</span>
    </button>
  )
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={`text-[11px] px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1 ${on ? 'bg-foreground/10 border-foreground/20 text-foreground font-medium' : 'bg-card border-border text-muted-foreground'}`}>
      {children}
    </button>
  )
}

const Dim = ({ children }: { children: ReactNode }) => <span className="text-muted-foreground">{children}</span>
const Ext = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="text-blue-600 hover:underline inline-flex items-center gap-0.5">{children}</a>
)

function Cell({ row: r, col, now }: { row: BoardRow; col: Exclude<BoardColumn, 'row'>; now: Date }) {
  const rep = r.report, blog = r.blog
  // A second blog from the same report leaves the report's cells blank, as in the sheet.
  if (r.continuation && ['date', 'reporter', 'due', 'report', 'lead_review', 'photos'].includes(col)) return null
  switch (col) {
    case 'date':
      return <><div className="text-foreground whitespace-nowrap">{shortDay(r.lead.starts_at)}</div><Dim>{fmtTime(r.lead.starts_at)}</Dim></>
    case 'topic':
      return (
        <div className="space-y-0.5">
          <Link to={rowLink(r)} onClick={e => e.stopPropagation()} className={`block font-medium text-foreground hover:underline leading-snug ${r.lead.status === 'dropped' ? 'line-through opacity-60' : ''}`}>
            {r.continuation ? <span className="text-muted-foreground">↳ another blog</span> : r.lead.title}
          </Link>
          {!r.continuation && (
            <div className="flex items-center gap-1 flex-wrap">
              <Dim>{r.lead.domain}{r.lead.venue && ` · ${r.lead.venue}`}</Dim>
              {r.lead.priority === 1 && <PriorityBadge priority={1} />}
              {r.lead.series && <span className="hub-badge bg-indigo-100 text-indigo-700">{r.lead.series}</span>}
            </div>
          )}
        </div>
      )
    case 'stage': {
      const waited = r.since ? now.getTime() - new Date(r.since).getTime() : 0
      const stuck = r.stage !== 'live' && r.stage !== 'dropped' && waited > STUCK_MS
      return (
        <div className="space-y-0.5">
          <span className={`hub-badge ${BOARD_STAGE_TONE[r.stage]}`}>{BOARD_STAGE_LABEL[r.stage]}</span>
          {r.stage !== 'dropped' && <div className="text-foreground">{r.stage === 'live' ? `by ${r.owner}` : r.owner}</div>}
          {r.since && r.stage !== 'dropped' && (
            <div className={stuck ? 'text-rose-600 font-medium' : 'text-muted-foreground'}>{r.stage === 'live' ? fmtWhen(r.since) : `waiting ${since(r.since, now)}`}</div>
          )}
        </div>
      )
    }
    case 'reporter':
      return rep ? <><div className="text-foreground">{rep.author_name}</div><Dim>{ROLE_LABEL[rep.role]}</Dim></>
        : r.stage === 'dropped' ? <Dim>—</Dim> : <span className="text-amber-700 dark:text-amber-300">Nobody yet</span>
    case 'due':
      if (!rep) return null
      if (rep.status === 'draft' || rep.status === 'changes_requested') return <DeadlineChip dueAt={rep.due_at} submitted={false} now={now} />
      return <><div className="text-foreground">In {fmtWhen(rep.first_submitted_at ?? rep.submitted_at)}</div>{rep.late ? <span className="hub-badge bg-rose-100 text-rose-700">Late</span> : <Dim>on time</Dim>}</>
    case 'report':
      if (!rep) return null
      return (
        <div className="space-y-1">
          <span className={`hub-badge ${STATUS_TONE[rep.status]}`}>{STATUS_LABEL[rep.status]}</span>
          {rep.headline && <div className="text-foreground line-clamp-2">{rep.headline}</div>}
          <div className="flex items-center gap-2 flex-wrap">
            {rep.doc_url && <Ext href={rep.doc_url}><Link2 className="w-3 h-3" /> Doc</Ext>}
            {rep.file_name && <Ext href={desk.reportFileUrl(rep.id)}><FileText className="w-3 h-3" /> PDF</Ext>}
            {!rep.doc_url && !rep.file_name && <Dim>Nothing attached</Dim>}
          </div>
        </div>
      )
    case 'lead_review':
      if (!rep) return null
      return (
        <div className="space-y-0.5">
          <div className="text-foreground">{rep.reviewer_name ?? <Dim>—</Dim>}</div>
          {rep.approved_at && <div className="text-emerald-700 dark:text-emerald-300">Approved {shortDay(rep.approved_at)}</div>}
          {!rep.approved_at && rep.status === 'in_review' && <Dim>Reviewing</Dim>}
          {!rep.approved_at && rep.status === 'submitted' && <Dim>Not opened yet</Dim>}
          {rep.sent_back_count > 0 && <span className="hub-badge bg-amber-100 text-amber-800">Sent back ×{rep.sent_back_count}</span>}
        </div>
      )
    case 'photos':
      if (!rep) return null
      return (
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            {rep.no_photos ? <Dim>None needed</Dim> : <span className={rep.photo_count ? 'text-foreground' : 'text-muted-foreground'}>{rep.photo_count} photo{rep.photo_count === 1 ? '' : 's'}</span>}
            {rep.photo_folder_url && <Ext href={rep.photo_folder_url}><FolderOpen className="w-3 h-3" /></Ext>}
          </div>
          {rep.sent_at ? <div className="text-teal-700 dark:text-teal-300">In tracker {shortDay(rep.sent_at)}</div> : rep.approved_at ? <Dim>Not in tracker</Dim> : null}
        </div>
      )
    case 'blog':
      if (blog) return (
        <div className="space-y-0.5">
          <div className="text-foreground font-medium line-clamp-2">{blog.title}</div>
          <div className="flex items-center gap-2 flex-wrap">
            <Dim>{blog.writer_name ?? '—'}</Dim>
            {blog.doc_url && <Ext href={blog.doc_url}><Link2 className="w-3 h-3" /> Doc</Ext>}
          </div>
          {(blog.status === 'writing' || blog.status === 'changes_requested') && <span className="hub-badge bg-muted text-muted-foreground">{BLOG_STATUS_LABEL[blog.status]}</span>}
        </div>
      )
      if (r.stage === 'admin') return <span className="text-blue-700 dark:text-blue-300">Ready to write</span>
      return null
    case 'blog_review':
      if (!blog) return null
      return (
        <div className="space-y-0.5">
          <div className="text-foreground">{blog.reviewer_name ?? <Dim>Not picked</Dim>}</div>
          {blog.status === 'in_review' && <Dim>Reviewing</Dim>}
          {blog.status === 'changes_requested' && <span className="hub-badge bg-amber-100 text-amber-800">Returned</span>}
          {blog.reviewed_at && blog.status !== 'changes_requested' && <div className="text-emerald-700 dark:text-emerald-300">Passed {shortDay(blog.reviewed_at)}</div>}
        </div>
      )
    case 'publish':
      if (!blog) return null
      if (blog.status === 'published') return (
        <div className="space-y-0.5">
          <Ext href={blog.live_url}><ExternalLink className="w-3 h-3" /> Live link</Ext>
          {blog.medium_url && <div><Ext href={blog.medium_url}>Medium</Ext></div>}
          <Dim>{blog.publisher_name} · {shortDay(blog.published_at!)}</Dim>
        </div>
      )
      if (blog.status === 'reviewed') return <span className="text-orange-700 dark:text-orange-300">Waiting for the publisher</span>
      return null
  }
}

function CommentPanel({ row, col, setCol, comments, meId, isAdmin, onClose, onChanged }: {
  row: BoardRow; col: BoardColumn; setCol: (c: BoardColumn) => void; comments: BoardComment[]
  meId: string; isAdmin: boolean; onClose: () => void; onChanged: () => void
}) {
  const [body, setBody] = useState('')
  const [tell, setTell] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showResolved, setShowResolved] = useState(false)
  const [scope, setScope] = useState<'cell' | 'row'>(col === 'row' ? 'row' : 'cell')
  const [tab, setTab] = useState<'comments' | 'history'>('comments')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { setScope(col === 'row' ? 'row' : 'cell'); box.current?.focus() }, [col])

  const shown = comments.filter(c => scope === 'row' || c.column_key === col)
  const open = shown.filter(c => !c.resolved_at)
  const resolved = shown.filter(c => c.resolved_at)
  const canTell = !!row.owner_id && row.owner_id !== meId

  async function post() {
    if (!body.trim()) return
    setBusy(true); setError(null)
    try {
      await desk.addComment({ lead_id: row.lead_id, row_key: row.key, column_key: col, body, notify: tell && canTell })
      setBody(''); onChanged()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not post the comment.') } finally { setBusy(false) }
  }
  async function act(fn: () => Promise<unknown>) {
    try { await fn(); onChanged() } catch (e) { setError(e instanceof Error ? e.message : 'That did not work.') }
  }

  return (
    <aside className="hub-card !p-0 xl:sticky xl:top-4 flex flex-col max-h-[calc(100vh-200px)]">
      <div className="p-3 border-b border-border space-y-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground leading-snug">{row.blog?.title ?? row.lead.title}</div>
            <div className="text-[11px] text-muted-foreground">{fmtWhen(row.lead.starts_at)}{row.report && ` · ${row.report.author_name}`}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close comments" className="p-1 rounded hover:bg-accent text-muted-foreground"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`hub-badge ${BOARD_STAGE_TONE[row.stage]}`}>{BOARD_STAGE_LABEL[row.stage]}</span>
          {row.stage !== 'dropped' && <span className="text-[11px] text-muted-foreground">waiting on {row.owner}</span>}
        </div>
        <div className="flex gap-1 pt-1.5 border-t border-border mt-1.5">
          {(['comments', 'history'] as const).map(t => (
            <button key={t} type="button" onClick={() => setTab(t)}
              className={`text-xs px-2.5 py-1 rounded-md ${tab === t ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
              {t === 'comments' ? `Comments (${comments.filter(c => !c.resolved_at).length})` : 'Topic history'}
            </button>
          ))}
        </div>
        {tab === 'comments' && <div className="flex gap-1 pt-1">
          {col !== 'row' && (
            <button type="button" onClick={() => setScope('cell')} className={`text-[11px] px-2 py-0.5 rounded ${scope === 'cell' ? 'bg-foreground/10 text-foreground font-medium' : 'text-muted-foreground'}`}>
              {COLUMN_LABEL[col]}
            </button>
          )}
          <button type="button" onClick={() => setScope('row')} className={`text-[11px] px-2 py-0.5 rounded ${scope === 'row' ? 'bg-foreground/10 text-foreground font-medium' : 'text-muted-foreground'}`}>
            Whole row ({comments.filter(c => !c.resolved_at).length})
          </button>
        </div>}
      </div>

      {tab === 'history' && (
        <div className="flex-1 overflow-y-auto p-3">
          <TopicHistory key={`${row.lead_id}:${comments.length}`} leadId={row.lead_id} />
        </div>
      )}
      {tab === 'comments' && <>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-[120px]">
        {open.length === 0 && <p className="text-xs text-muted-foreground">No open comments {scope === 'cell' ? 'on this cell' : 'on this row'}.</p>}
        {open.map(c => <CommentItem key={c.id} c={c} showCol={scope === 'row'} onCol={() => setCol(c.column_key)}
          canDelete={c.author_id === meId || isAdmin} onResolve={() => act(() => desk.resolveComment(c.id, true))}
          onDelete={() => confirm('Delete this comment?') && act(() => desk.deleteComment(c.id))} />)}
        {resolved.length > 0 && (
          <button type="button" className="text-[11px] text-muted-foreground hover:underline" onClick={() => setShowResolved(s => !s)}>
            {showResolved ? 'Hide' : 'Show'} {resolved.length} resolved
          </button>
        )}
        {showResolved && resolved.map(c => <CommentItem key={c.id} c={c} showCol={scope === 'row'} onCol={() => setCol(c.column_key)}
          canDelete={c.author_id === meId || isAdmin} onReopen={() => act(() => desk.resolveComment(c.id, false))}
          onDelete={() => confirm('Delete this comment?') && act(() => desk.deleteComment(c.id))} />)}
      </div>

      <div className="p-3 border-t border-border space-y-2">
        <div className="text-[11px] text-muted-foreground">Comment on <b className="text-foreground">{COLUMN_LABEL[col]}</b></div>
        <textarea ref={box} className="hub-input min-h-16 text-sm" value={body} onChange={e => setBody(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void post() } }}
          placeholder="Write a comment… (⌘/Ctrl + Enter to post)" />
        <div className="flex items-center gap-2 flex-wrap">
          {canTell && (
            <label className="text-[11px] text-muted-foreground inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={tell} onChange={e => setTell(e.target.checked)} /> Tell {row.owner}
            </label>
          )}
          <button type="button" className={`${btn.primary} ml-auto !py-1.5`} disabled={busy || !body.trim()} onClick={() => void post()}>Comment</button>
        </div>
        <ErrorLine error={error} />
      </div>
      </>}
    </aside>
  )
}

function CommentItem({ c, showCol, onCol, canDelete, onResolve, onReopen, onDelete }: {
  c: BoardComment; showCol: boolean; onCol: () => void; canDelete: boolean
  onResolve?: () => void; onReopen?: () => void; onDelete: () => void
}) {
  return (
    <div className={`rounded-lg border p-2.5 text-sm ${c.resolved_at ? 'border-border opacity-70' : 'border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-900'}`}>
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground flex-wrap">
        <span className="font-medium text-foreground">{c.author_name ?? 'Someone'}</span>
        <span>{fmtWhen(c.created_at)}</span>
        {showCol && c.column_key !== 'row' && (
          <button type="button" onClick={onCol} className="hub-badge bg-muted text-muted-foreground hover:text-foreground">{COLUMN_LABEL[c.column_key]}</button>
        )}
      </div>
      <p className="mt-1 whitespace-pre-line text-foreground">{c.body}</p>
      <div className="flex items-center gap-3 mt-1.5 text-[11px]">
        {onResolve && <button type="button" onClick={onResolve} className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-300"><Check className="w-3 h-3" /> Resolve</button>}
        {onReopen && <button type="button" onClick={onReopen} className="inline-flex items-center gap-1 text-muted-foreground hover:underline"><RotateCcw className="w-3 h-3" /> Reopen</button>}
        {c.resolved_at && <span className="text-muted-foreground">Resolved by {c.resolved_by_name ?? '—'}</span>}
        {canDelete && <button type="button" onClick={onDelete} className="inline-flex items-center gap-1 text-rose-600 hover:underline ml-auto"><Trash2 className="w-3 h-3" /></button>}
      </div>
    </div>
  )
}
