import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { FileSpreadsheet, Copy, ImageOff, ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import { desk, fmtWhen, type Photo, type Report } from '@/lib/content-desk'
import { DeskFrame, Empty, ErrorLine, PriorityBadge, btn, useDeskMe } from './DeskShell'
import { PhotosPanel, ReportDocLinks } from './DeskReport'

export default function DeskTracker() {
  const { me } = useDeskMe()
  const [params] = useSearchParams()
  const [approved, setApproved] = useState<Report[] | null>(null)
  const [sent, setSent] = useState<Report[]>([])
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(params.get('report'))

  const load = useCallback(() => {
    desk.approvedReports().then(r => { setApproved(r); setError(null) }).catch(e => setError(e instanceof Error ? e.message : 'Could not load.'))
    desk.sentReports().then(setSent).catch(() => undefined)
  }, [])
  useEffect(() => { load() }, [load])

  if (me && !me.user.can.tracker) {
    return <DeskFrame title="Photos & tracker"><Empty>Sending to the tracker is with the Content Admin.</Empty></DeskFrame>
  }
  const trackerReady = !!me?.google.tracker
  const needPhotos = (approved ?? []).filter(r => !r.photo_count && !r.no_photos)
  const ready = (approved ?? []).filter(r => r.photo_count || r.no_photos)

  return (
    <DeskFrame title="Photos & tracker" subtitle="Approved reports collect their photos here, then go to the PU internal tracker for the article team.">
      {!trackerReady && (
        <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          The tracker sheet isn't connected yet, so “Send” isn't available — you can copy a report's row and paste it into the sheet, then mark it added.
          {' '}<Link to="/content/desk/settings" className="underline">Connect it in Settings</Link>.
        </p>
      )}
      <ErrorLine error={error} />

      <Section title={`Waiting for photos (${needPhotos.length})`}>
        {approved && needPhotos.length === 0 && <p className="text-xs text-muted-foreground px-1">None.</p>}
        {needPhotos.map(r => (
          <Row key={r.id} r={r} open={open === r.id} onToggle={() => setOpen(o => o === r.id ? null : r.id)}
            trackerReady={trackerReady} driveReady={!!me?.google.photos} onChanged={load} />
        ))}
      </Section>

      <Section title={`Ready for the tracker (${ready.length})`}>
        {approved && ready.length === 0 && <p className="text-xs text-muted-foreground px-1">None.</p>}
        {ready.map(r => (
          <Row key={r.id} r={r} open={open === r.id} onToggle={() => setOpen(o => o === r.id ? null : r.id)}
            trackerReady={trackerReady} driveReady={!!me?.google.photos} onChanged={load} />
        ))}
      </Section>

      <Section title="Recently in the tracker">
        {sent.length === 0 ? <Empty>Nothing sent yet.</Empty> : (
          <div className="hub-card p-0 overflow-x-auto">
            <table className="w-full text-sm min-w-[560px]">
              <thead><tr className="text-[10px] uppercase tracking-widest text-muted-foreground border-b border-border">
                <th className="text-left font-medium px-4 py-2">Report</th><th className="text-left font-medium px-3 py-2">By</th>
                <th className="text-left font-medium px-3 py-2">Sent</th><th className="text-left font-medium px-3 py-2">Where</th>
              </tr></thead>
              <tbody>
                {sent.slice(0, 40).map(r => (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-2 text-foreground truncate max-w-[280px]">{r.headline || r.lead_title}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{r.author_name}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">{fmtWhen(r.sent_at)}</td>
                    <td className="px-3 py-2 text-[11px] font-mono text-muted-foreground truncate max-w-[180px]" title={r.tracker_range ?? ''}>{r.tracker_range}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </DeskFrame>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="space-y-2"><h2 className="text-xs uppercase tracking-widest text-muted-foreground">{title}</h2>{children}</section>
}

function Row({ r, open, onToggle, trackerReady, driveReady, onChanged }: {
  r: Report; open: boolean; onToggle: () => void; trackerReady: boolean; driveReady: boolean; onChanged: () => void
}) {
  const [report, setReport] = useState(r)
  const [photos, setPhotos] = useState<Photo[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => setReport(r), [r])
  useEffect(() => { if (open && !photos) desk.report(r.id).then(d => setPhotos(d.photos)).catch(() => setPhotos([])) }, [open, photos, r.id])

  const hasPhotos = report.photo_count > 0 || report.no_photos

  async function send(manual: boolean) {
    if (manual && !confirm('Mark this report as added to the tracker by hand?')) return
    setBusy(true); setError(null)
    try { await desk.send(report.id, manual); onChanged() } catch (e) { setError(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  async function copyRow() {
    const row = await desk.trackerRow(report.id)
    await navigator.clipboard.writeText(row.map(c => c.replace(/\t/g, ' ').replace(/\n/g, ' ⏎ ')).join('\t'))
    setCopied(true); setTimeout(() => setCopied(false), 2500)
  }

  return (
    <div className="hub-card !p-0">
      <div className="flex items-center gap-3 px-4 py-3 flex-wrap">
        <button type="button" onClick={onToggle} className="text-muted-foreground" aria-label={open ? 'Collapse' : 'Expand'}>
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground truncate">{report.headline || report.lead_title}</div>
          <div className="text-[11px] text-muted-foreground truncate">{report.author_name} · {report.domain} · approved {fmtWhen(report.approved_at)}</div>
        </div>
        <PriorityBadge priority={report.priority} />
        <span className={`hub-badge ${hasPhotos ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
          {report.no_photos ? 'No photos needed' : `${report.photo_count} photo${report.photo_count === 1 ? '' : 's'}`}
        </span>
        <div className="flex items-center gap-1.5">
          {trackerReady ? (
            <button type="button" className={btn.primary} disabled={busy || !hasPhotos} onClick={() => send(false)}
              title={hasPhotos ? 'Append it to the tracker sheet' : 'Add photos first, or mark it as needing none'}>
              <FileSpreadsheet className="w-4 h-4" /> {busy ? 'Sending…' : 'Send to tracker'}
            </button>
          ) : <>
            <button type="button" className={btn.small} onClick={copyRow}><Copy className="w-3 h-3" /> {copied ? 'Copied' : 'Copy row'}</button>
            <button type="button" className={btn.small} disabled={busy || !hasPhotos} onClick={() => send(true)}>Mark added</button>
          </>}
        </div>
      </div>
      <ErrorLine error={error} />
      {open && (
        <div className="border-t border-border px-4 py-3 space-y-3">
          <ReportDocLinks report={report} />
          {report.body.trim() && <p className="text-sm text-foreground whitespace-pre-line line-clamp-6">{report.body}</p>}
          <Link to={`/content/desk/review?report=${report.id}`} className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">Open the full report <ExternalLink className="w-3 h-3" /></Link>
          {photos && (
            <PhotosPanel report={report} photos={photos} canUpload driveReady={driveReady}
              onChange={p => { setPhotos(p.photos); if (p.report) setReport(p.report); else setReport(cur => ({ ...cur, photo_count: p.photos.length })); onChanged() }} />
          )}
          <button type="button" className={btn.small}
            onClick={async () => { setReport(await desk.noPhotos(report.id, !report.no_photos)); onChanged() }}>
            <ImageOff className="w-3 h-3" /> {report.no_photos ? 'Photos are needed after all' : 'No photos needed for this one'}
          </button>
        </div>
      )}
    </div>
  )
}
