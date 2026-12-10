import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, Undo2, Layers, Eye } from 'lucide-react'
import { CHECKLIST, desk, fmtWhen, type DeskPermissions, type Photo, type Report, type ReviewChecklist } from '@/lib/content-desk'
import { DeadlineChip, DeskFrame, Empty, ErrorLine, PriorityBadge, StatusBadge, activityText, btn, useDeskMe, useNow } from './DeskShell'
import { PhotosPanel, ReportEditor } from './DeskReport'

type Queue = Awaited<ReturnType<typeof desk.reviewQueue>>

export default function DeskReview() {
  const { me } = useDeskMe()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState<Queue | null>(null)
  const [error, setError] = useState<string | null>(null)
  const selected = params.get('report')

  const load = useCallback(() => {
    desk.reviewQueue().then(d => { setQ(d); setError(null) }).catch(e => setError(e instanceof Error ? e.message : 'Could not load the review queue.'))
  }, [])
  useEffect(() => { load() }, [load])
  const open = (id: string) => { params.set('report', id); setParams(params) }

  async function release(seriesId: string, name?: string) {
    if (!confirm(`Review “${name ?? 'this series'}” now, without waiting for the remaining reports?`)) return
    await desk.updateSeries(seriesId, { released: true }); load()
  }

  const overdue = (q?.outstanding ?? []).filter(r => new Date(r.due_at) < now)
  const pending = (q?.outstanding ?? []).filter(r => new Date(r.due_at) >= now)

  if (me && !me.user.can.review && !me.user.can.approve) {
    return <DeskFrame title="Review"><Empty>Reviewing is with the Content Admin.</Empty></DeskFrame>
  }
  const can = me?.user.can

  return (
    <DeskFrame title="Review" subtitle="Check facts, fit for the website, LinkedIn, and anything that shouldn't be there — then approve or send back.">
      <ErrorLine error={error} />
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(280px,360px)_1fr] gap-5 items-start">
        <aside className="space-y-4">
          <Lane title={`Ready for review (${q?.ready.length ?? 0})`}>
            {q && q.ready.length === 0 && <p className="text-xs text-muted-foreground">Nothing waiting. </p>}
            {q?.ready.map(r => <QueueItem key={r.id} r={r} active={selected === r.id} onOpen={open} now={now} />)}
          </Lane>

          {(q?.series.length ?? 0) > 0 && (
            <Lane title="Waiting for the rest of a series">
              {q!.series.map(s => (
                <div key={s.id} className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-2.5 space-y-1.5 dark:bg-indigo-950/20 dark:border-indigo-900">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-foreground font-medium inline-flex items-center gap-1.5"><Layers className="w-3.5 h-3.5" /> {s.name}</span>
                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground">{s.submitted}/{s.total} in</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-indigo-500" style={{ width: `${s.total ? (s.submitted / s.total) * 100 : 0}%` }} /></div>
                  {q!.waiting.filter(r => r.series_id === s.id).map(r => <QueueItem key={r.id} r={r} active={selected === r.id} onOpen={open} now={now} compact />)}
                  {can?.review && <button type="button" className="text-[11px] text-indigo-700 hover:underline dark:text-indigo-300" onClick={() => release(s.id, s.name)}>Review now anyway</button>}
                </div>
              ))}
            </Lane>
          )}

          <Lane title={`Not in yet (${q?.outstanding.length ?? 0})`}>
            {overdue.length > 0 && <p className="text-[11px] text-rose-600 font-medium">{overdue.length} overdue</p>}
            {[...overdue, ...pending].map(r => (
              <div key={r.id} className="rounded-lg border border-border px-3 py-2 text-xs">
                <div className="text-foreground truncate">{r.lead_title}</div>
                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                  <span className="text-muted-foreground">{r.author_name}</span>
                  <DeadlineChip dueAt={r.due_at} submitted={false} now={now} />
                  {r.status === 'changes_requested' && <StatusBadge status={r.status} />}
                </div>
              </div>
            ))}
          </Lane>
        </aside>
        <main>
          {selected
            ? <ReviewPane key={selected} id={selected} can={can} driveReady={!!me?.google.photos} onChanged={load} />
            : <Empty>Choose a report to review.</Empty>}
        </main>
      </div>
    </DeskFrame>
  )
}

function Lane({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="space-y-2"><h2 className="text-xs uppercase tracking-widest text-muted-foreground">{title}</h2>{children}</section>
}

function QueueItem({ r, active, onOpen, compact }: { r: Report; active: boolean; onOpen: (id: string) => void; now?: Date; compact?: boolean }) {
  return (
    <button type="button" onClick={() => onOpen(r.id)}
      className={`w-full text-left ${compact ? 'rounded-lg bg-card border border-border px-2.5 py-1.5' : 'hub-card !p-3'} hover:shadow-md transition-shadow ${active ? 'ring-2 ring-blue-500' : ''}`}>
      <span className="block text-sm text-foreground font-medium truncate">{r.lead_title}</span>
      <span className="block text-[11px] text-muted-foreground truncate">{r.author_name} · submitted {fmtWhen(r.submitted_at)}</span>
      {!compact && (
        <span className="flex items-center gap-1 mt-1 flex-wrap">
          <StatusBadge status={r.status} />
          <PriorityBadge priority={r.priority} />
          {r.submitted_at && new Date(r.submitted_at) > new Date(r.due_at) && <span className="hub-badge bg-rose-100 text-rose-700">Late</span>}
          {r.sent_back_count > 0 && <span className="hub-badge bg-amber-100 text-amber-800">Sent back ×{r.sent_back_count}</span>}
        </span>
      )}
    </button>
  )
}

function ReviewPane({ id, can, driveReady, onChanged }: { id: string; can?: DeskPermissions; driveReady: boolean; onChanged: () => void }) {
  const [report, setReport] = useState<Report | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [activity, setActivity] = useState<Awaited<ReturnType<typeof desk.report>>['activity']>([])
  const [hold, setHold] = useState<{ held: boolean; submitted: number; total: number } | null>(null)
  const [check, setCheck] = useState<Partial<ReviewChecklist>>({})
  const [note, setNote] = useState('')
  const [showOriginal, setShowOriginal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [doneMsg, alertDone] = useFlash()

  useEffect(() => {
    desk.report(id).then(async r => {
      setPhotos(r.photos); setActivity(r.activity); setHold(r.hold); setCheck(r.report.checklist ?? {})
      // Opening a submitted report claims it, so two reviewers don't both work on it.
      const claimed = r.report.status === 'submitted' && !r.hold.held && can?.review ? await desk.startReview(id).catch(() => r.report) : r.report
      setReport(claimed)
    }).catch(e => setError(e instanceof Error ? e.message : 'Report not found.'))
  }, [id, can?.review])

  if (error && !report) return <div className="hub-card text-sm text-rose-600">{error}</div>
  if (!report) return <div className="hub-card text-sm text-muted-foreground">Loading…</div>

  const reviewable = report.status === 'submitted' || report.status === 'in_review'
  const edited = report.submitted_body != null && report.submitted_body !== report.body

  async function act(fn: () => Promise<Report>, done: string) {
    if (dirty) return setError('Save your corrections first.')
    setBusy(true); setError(null)
    try { setReport(await fn()); onChanged(); setNote(''); setError(null); alertDone(done) }
    catch (e) { setError(e instanceof Error ? e.message : 'That did not work.') } finally { setBusy(false) }
  }
  return (
    <div className="hub-card space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-lg font-serif text-foreground">{report.lead_title}</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {report.author_name} · {report.domain}{report.venue && ` · ${report.venue}`} · session {fmtWhen(report.starts_at)}
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <StatusBadge status={report.status} />
          {report.submitted_at && <DeadlineChip dueAt={report.due_at} submitted now={new Date()} />}
          {report.submitted_at && new Date(report.submitted_at) > new Date(report.due_at) && <span className="hub-badge bg-rose-100 text-rose-700">Late</span>}
        </div>
      </div>

      {hold?.held && (
        <p className="text-xs text-indigo-800 bg-indigo-50 rounded-lg p-2 dark:bg-indigo-950/30 dark:text-indigo-200">
          “{report.series_name}” is waiting for {hold.total - hold.submitted} more report(s). You can read and correct this one; approving waits until the series is complete or released.
        </p>
      )}
      {doneMsg && <p className="text-sm text-emerald-700 bg-emerald-50 rounded-lg p-2 dark:bg-emerald-950/30 dark:text-emerald-300">{doneMsg}</p>}

      {edited && (
        <button type="button" className={btn.small} onClick={() => setShowOriginal(s => !s)}>
          <Eye className="w-3 h-3" /> {showOriginal ? 'Hide' : 'Show'} what the reporter sent
        </button>
      )}
      {showOriginal && (
        <pre className="text-xs whitespace-pre-wrap bg-muted/40 rounded-lg p-3 max-h-64 overflow-y-auto font-sans text-muted-foreground">{report.submitted_body}</pre>
      )}

      <ReportEditor report={report} readOnly={!can?.review || !['submitted', 'in_review', 'approved'].includes(report.status)} autosave={false}
        onSaved={setReport} onDirty={setDirty} />

      {reviewable && (
        <div className="border-t border-border pt-3 space-y-3">
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium text-foreground mb-1">Before approving</legend>
            {CHECKLIST.map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                <input type="checkbox" checked={!!check[k]} onChange={e => setCheck(c => ({ ...c, [k]: e.target.checked }))} />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            {!can?.approve && <p className="text-xs text-muted-foreground">Tick the checklist as you go — approval is with the Content Admin.</p>}
            {can?.approve && <button type="button" className={btn.primary} disabled={busy || CHECKLIST.some(([k]) => !check[k]) || !!hold?.held}
              onClick={() => act(() => desk.approve(report.id, check), 'Approved. The reporter has been asked for photos if there are none yet.')}>
              <CheckCircle2 className="w-4 h-4" /> Approve
            </button>}
          </div>
          {can?.review && <div className="space-y-1.5">
            <label className="hub-label">Or send it back</label>
            <textarea className="hub-input min-h-16" value={note} onChange={e => setNote(e.target.value)}
              placeholder="What needs fixing — the reporter sees exactly this, and gets 24 hours." />
            <button type="button" className={btn.secondary} disabled={busy || note.trim().length < 5}
              onClick={() => act(() => desk.sendBack(report.id, note), 'Sent back with your note.')}>
              <Undo2 className="w-4 h-4" /> Send back
            </button>
          </div>}
        </div>
      )}
      {report.status === 'approved' && (
        <p className="text-xs text-muted-foreground border-t border-border pt-3">
          Approved by {report.reviewer_name ?? '—'} {fmtWhen(report.approved_at)}. It goes to the tracker from <b>Photos &amp; tracker</b>.
          {' '}{can?.review && <button type="button" className="text-amber-700 hover:underline" onClick={() => { const n = prompt('What needs fixing?'); if (n && n.trim().length >= 5) void act(() => desk.sendBack(report.id, n), 'Sent back.') }}>Send back after all</button>}
        </p>
      )}

      <div className="border-t border-border pt-3">
        <PhotosPanel report={report} photos={photos} canUpload={report.status !== 'sent'} driveReady={driveReady}
          onChange={p => { setPhotos(p.photos); if (p.report) setReport(p.report) }} />
      </div>

      {activity.length > 0 && (
        <details className="border-t border-border pt-3">
          <summary className="text-xs text-muted-foreground cursor-pointer">History</summary>
          <ul className="text-xs text-muted-foreground space-y-1 mt-2">
            {activity.map(a => <li key={a.id}><span className="text-foreground">{a.actor_name ?? '—'}</span> {activityText(a.action, a.detail)} · {fmtWhen(a.at)}</li>)}
          </ul>
        </details>
      )}
      <ErrorLine error={error} />
    </div>
  )
}

function useFlash(): [string | null, (m: string) => void] {
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 5000); return () => clearTimeout(t) }, [msg])
  return [msg, setMsg]
}
