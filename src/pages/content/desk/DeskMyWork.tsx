import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Send, MessageSquareWarning, MapPin, Clock, Layers, ExternalLink } from 'lucide-react'
import { desk, fmtTime, fmtWhen, ROLE_LABEL, BLOG_STATUS_LABEL, BLOG_STATUS_TONE, type Blog, type Photo, type Report } from '@/lib/content-desk'
import { DeadlineChip, DeskFrame, Empty, ErrorLine, PriorityBadge, StatusBadge, btn, useDeskMe, useNow } from './DeskShell'
import { PhotosPanel, ReportEditor } from './DeskReport'

export default function DeskMyWork() {
  const { me } = useDeskMe()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<{ queue: Report[]; reports: Report[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const selected = params.get('report')

  const load = useCallback(() => {
    desk.myReports().then(d => { setData(d); setError(null) }).catch(e => setError(e instanceof Error ? e.message : 'Could not load your work.'))
  }, [])
  useEffect(() => { load() }, [load])

  // Open the first thing to do when nothing is chosen.
  useEffect(() => {
    if (!selected && data?.queue[0] && window.matchMedia('(min-width: 1024px)').matches) {
      params.set('report', data.queue[0].id); setParams(params, { replace: true })
    }
  }, [data, selected]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = (id: string) => { params.set('report', id); setParams(params) }
  const inProgress = (data?.reports ?? []).filter(r => ['submitted', 'in_review', 'approved'].includes(r.status))
  const done = (data?.reports ?? []).filter(r => r.status === 'sent').slice(0, 10)

  return (
    <DeskFrame title="My work" subtitle="Your reports in the order to do them. Each is due 48 hours after the session.">
      <ErrorLine error={error} />
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(280px,360px)_1fr] gap-5 items-start">
        <aside className="space-y-4">
          <section className="space-y-2">
            <h2 className="text-xs uppercase tracking-widest text-muted-foreground">To do, in this order</h2>
            {data && data.queue.length === 0 && <Empty>Nothing to write right now. 🎉</Empty>}
            <ol className="space-y-2">
              {data?.queue.map((r, i) => (
                <li key={r.id}>
                  <button type="button" onClick={() => open(r.id)}
                    className={`w-full text-left hub-card !p-3 flex gap-3 hover:shadow-md transition-shadow ${selected === r.id ? 'ring-2 ring-blue-500' : ''}`}>
                    <span className={`w-6 h-6 shrink-0 rounded-full text-xs font-semibold flex items-center justify-center ${i === 0 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground truncate">{r.lead_title}</span>
                      <span className="block text-[11px] text-muted-foreground truncate">{r.domain} · {fmtWhen(r.slot_start ?? r.starts_at)}</span>
                      <span className="flex items-center gap-1 mt-1 flex-wrap">
                        <DeadlineChip dueAt={r.due_at} submitted={false} now={now} />
                        {r.status === 'changes_requested' && <StatusBadge status={r.status} />}
                        <PriorityBadge priority={r.priority} />
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
          {inProgress.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs uppercase tracking-widest text-muted-foreground">With the reviewer</h2>
              {inProgress.map(r => (
                <button key={r.id} type="button" onClick={() => open(r.id)}
                  className={`w-full text-left rounded-lg border border-border px-3 py-2 hover:bg-accent/40 ${selected === r.id ? 'ring-2 ring-blue-500' : ''}`}>
                  <span className="block text-sm text-foreground truncate">{r.lead_title}</span>
                  <span className="flex items-center gap-1 mt-1"><StatusBadge status={r.status} />
                    {r.status === 'approved' && !r.photo_count && !r.no_photos && <span className="hub-badge bg-amber-100 text-amber-800">Photos needed</span>}
                  </span>
                </button>
              ))}
            </section>
          )}
          {done.length > 0 && (
            <section className="space-y-1">
              <h2 className="text-xs uppercase tracking-widest text-muted-foreground">Recently in the tracker</h2>
              {done.map(r => (
                <button key={r.id} type="button" onClick={() => open(r.id)} className="block w-full text-left text-xs text-muted-foreground hover:text-foreground truncate py-0.5">
                  ✓ {r.lead_title}
                </button>
              ))}
            </section>
          )}
        </aside>

        <main>
          {selected
            ? <ReportPane key={selected} id={selected} meId={me?.user.id ?? ''} driveReady={!!me?.google.photos} now={now} onChanged={load} />
            : <Empty>Choose a report on the left.</Empty>}
        </main>
      </div>
    </DeskFrame>
  )
}

/** What became of the report: the blogs written from it, with their live links once published. */
function BlogsFromReport({ reportId }: { reportId: string }) {
  const [blogs, setBlogs] = useState<Blog[] | null>(null)
  useEffect(() => { desk.blogsFor(reportId).then(setBlogs).catch(() => setBlogs([])) }, [reportId])
  if (!blogs?.length) return null
  return (
    <div className="border-t border-border pt-3 space-y-1.5">
      <h3 className="text-sm font-medium text-foreground">Blogs from this report</h3>
      {blogs.map(b => (
        <div key={b.id} className="flex items-center gap-2 text-sm flex-wrap">
          <span className={`hub-badge ${BLOG_STATUS_TONE[b.status]}`}>{BLOG_STATUS_LABEL[b.status]}</span>
          <span className="text-foreground">{b.title}</span>
          {b.live_url && <a href={b.live_url} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">Live <ExternalLink className="w-3 h-3" /></a>}
        </div>
      ))}
    </div>
  )
}

function ReportPane({ id, meId, driveReady, now, onChanged }: { id: string; meId: string; driveReady: boolean; now: Date; onChanged: () => void }) {
  const [report, setReport] = useState<Report | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [hold, setHold] = useState<{ held: boolean; submitted: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    desk.report(id).then(r => { setReport(r.report); setPhotos(r.photos); setHold(r.hold) })
      .catch(e => setError(e instanceof Error ? e.message : 'Report not found.'))
  }, [id])

  if (error) return <div className="hub-card text-sm text-rose-600">{error}</div>
  if (!report) return <div className="hub-card text-sm text-muted-foreground">Loading…</div>

  const mine = report.author_id === meId
  const editable = mine && (report.status === 'draft' || report.status === 'changes_requested')

  async function submit() {
    if (!report) return
    if (dirty) return setError('Wait a moment — your last changes are still saving.')
    setBusy(true); setError(null)
    try {
      const r = await desk.submit(report.id)
      setReport(r.report)
      setNotice(r.hold.held
        ? `Submitted. “${r.report.series_name}” waits until all its reports are in (${r.hold.submitted} of ${r.hold.total}).`
        : 'Submitted — the reviewer has been told.')
      onChanged()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not submit.') } finally { setBusy(false) }
  }

  return (
    <div className="hub-card space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-lg font-serif text-foreground">{report.lead_title}</h2>
          <p className="text-xs text-muted-foreground flex items-center gap-3 flex-wrap mt-0.5">
            <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" /> {fmtWhen(report.slot_start ?? report.starts_at)}{(report.slot_end ?? report.ends_at) && `–${fmtTime(report.slot_end ?? report.ends_at)}`}</span>
            {report.venue && <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" /> {report.venue}</span>}
            <span>{report.domain} · {ROLE_LABEL[report.role]}</span>
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <StatusBadge status={report.status} />
          <DeadlineChip dueAt={report.due_at} submitted={!editable} now={now} />
          <PriorityBadge priority={report.priority} />
        </div>
      </div>

      {report.series_name && (
        <p className="text-xs text-indigo-800 bg-indigo-50 rounded-lg p-2 inline-flex items-center gap-1.5 dark:bg-indigo-950/30 dark:text-indigo-200">
          <Layers className="w-3.5 h-3.5" /> Part of “{report.series_name}”{hold?.held && ` — ${hold.submitted} of ${hold.total} reports in`}.
        </p>
      )}
      {report.status === 'changes_requested' && report.review_note && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          <p className="font-medium inline-flex items-center gap-1.5"><MessageSquareWarning className="w-4 h-4" /> {report.reviewer_name ?? 'The reviewer'} asked for changes</p>
          <p className="mt-1 whitespace-pre-line">{report.review_note}</p>
          <p className="text-xs mt-1">Fix it and resubmit by {fmtWhen(report.due_at)}.</p>
        </div>
      )}
      {notice && <p className="text-sm text-emerald-700 bg-emerald-50 rounded-lg p-2 dark:bg-emerald-950/30 dark:text-emerald-300">{notice}</p>}

      <ReportEditor report={report} readOnly={!editable} autosave={editable} onSaved={setReport} onDirty={setDirty} />

      {editable && (
        <div className="flex items-center gap-3 flex-wrap border-t border-border pt-3">
          <button type="button" className={btn.primary} onClick={submit} disabled={busy}>
            <Send className="w-4 h-4" /> {busy ? 'Submitting…' : report.status === 'changes_requested' ? 'Resubmit for review' : 'Submit for review'}
          </button>
          <span className="text-[11px] text-muted-foreground">Your draft saves as you type. Attach the PDF or doc link, then submit — it goes to the Content Lead for review.</span>
        </div>
      )}
      {!editable && report.status !== 'sent' && (
        <p className="text-xs text-muted-foreground border-t border-border pt-3">
          {report.status === 'approved' ? 'Approved — add the photos below so it can go to the tracker.' : 'With the reviewer. You will be told if anything needs changing.'}
        </p>
      )}

      {report.blog_count > 0 && <BlogsFromReport reportId={report.id} />}

      {/* Photos can come in at any point — often the interviewee sends them days later. */}
      <div className="border-t border-border pt-3">
        <PhotosPanel report={report} photos={photos} canUpload={mine && report.status !== 'sent'} driveReady={driveReady}
          onChange={p => { setPhotos(p.photos); if (p.report) setReport(p.report) }} />
      </div>
      <ErrorLine error={error} />
    </div>
  )
}
