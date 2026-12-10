import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2, Upload, ExternalLink, ImageOff, Loader2 } from 'lucide-react'
import { desk, fmtWhen, type Person, type Photo, type Report } from '@/lib/content-desk'
import { ErrorLine, btn } from './DeskShell'

export interface ReportText { headline: string; body: string; people: Person[]; links: string[] }
export const textOf = (r: Report): ReportText => ({ headline: r.headline, body: r.body, people: r.people ?? [], links: r.links ?? [] })

/**
 * The report's words: headline, body, the people met, links. With `autosave`
 * (the reporter's draft) every pause in typing is saved, so a closed tab
 * loses nothing. The reviewer saves explicitly.
 */
export function ReportEditor({ report, readOnly, autosave, onSaved, onDirty }: {
  report: Report; readOnly: boolean; autosave: boolean
  onSaved: (r: Report) => void; onDirty?: (dirty: boolean) => void
}) {
  const [t, setT] = useState<ReportText>(() => textOf(report))
  const [state, setState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved')
  const [error, setError] = useState<string | null>(null)
  const version = useRef(report.version)
  const latest = useRef(t)
  latest.current = t

  // A different report, or a newer version saved elsewhere, replaces the text.
  useEffect(() => { setT(textOf(report)); version.current = report.version; setState('saved') }, [report.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state === 'saved') version.current = report.version }, [report.version, state])
  useEffect(() => { onDirty?.(state === 'dirty' || state === 'saving') }, [state, onDirty])

  async function save(): Promise<Report | null> {
    setState('saving'); setError(null)
    try {
      const r = await desk.saveReport(report.id, { ...latest.current, version: version.current })
      version.current = r.version
      setState('saved'); onSaved(r)
      return r
    } catch (e) {
      setState('error'); setError(e instanceof Error ? e.message : 'Could not save.')
      return null
    }
  }

  useEffect(() => {
    if (!autosave || state !== 'dirty') return
    const id = setTimeout(() => { void save() }, 1200)
    return () => clearTimeout(id)
  }, [t, autosave, state]) // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (patch: Partial<ReportText>) => { setT(cur => ({ ...cur, ...patch })); setState('dirty') }
  const setPerson = (i: number, p: Partial<Person>) => edit({ people: t.people.map((x, j) => j === i ? { ...x, ...p } : x) })
  const words = t.body.trim() ? t.body.trim().split(/\s+/).length : 0

  return (
    <div className="space-y-3">
      <div>
        <label className="hub-label">Headline</label>
        <input className="hub-input" value={t.headline} readOnly={readOnly} onChange={e => edit({ headline: e.target.value })}
          placeholder="A line the article team can start from" />
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label className="hub-label">Report</label>
          <span className="text-[11px] text-muted-foreground">{words} words</span>
        </div>
        <textarea className="hub-input min-h-[260px] leading-relaxed" value={t.body} readOnly={readOnly} onChange={e => edit({ body: e.target.value })}
          placeholder={'What happened, who spoke, the key points, numbers and outcomes.\nWrite it as you would tell it — the reviewer will tidy it.'} />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="hub-label !mb-0">People met / interviewed</label>
          {!readOnly && <button type="button" className={btn.small} onClick={() => edit({ people: [...t.people, { name: '' }] })}><Plus className="w-3 h-3" /> Add person</button>}
        </div>
        {t.people.length === 0 && <p className="text-[11px] text-muted-foreground">Names, designations and LinkedIn of the people you met — the photo request goes to them.</p>}
        {t.people.map((p, i) => (
          <div key={i} className="rounded-lg border border-border p-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input className="hub-input" value={p.name} readOnly={readOnly} onChange={e => setPerson(i, { name: e.target.value })} placeholder="Name" />
            <input className="hub-input" value={p.designation ?? ''} readOnly={readOnly} onChange={e => setPerson(i, { designation: e.target.value })} placeholder="Designation, department" />
            <input className="hub-input" value={p.linkedin ?? ''} readOnly={readOnly} onChange={e => setPerson(i, { linkedin: e.target.value })} placeholder="LinkedIn profile link" />
            <input className="hub-input" value={p.contact ?? ''} readOnly={readOnly} onChange={e => setPerson(i, { contact: e.target.value })} placeholder="Phone / email (for photos)" />
            <textarea className="hub-input sm:col-span-2 min-h-14" value={p.quote ?? ''} readOnly={readOnly} onChange={e => setPerson(i, { quote: e.target.value })} placeholder="Quote (optional)" />
            {!readOnly && (
              <button type="button" className="text-[11px] text-rose-600 hover:underline justify-self-start" onClick={() => edit({ people: t.people.filter((_, j) => j !== i) })}>Remove</button>
            )}
          </div>
        ))}
      </div>

      <div>
        <label className="hub-label">Links (LinkedIn posts, event page)</label>
        <textarea className="hub-input min-h-14 text-xs" readOnly={readOnly} value={t.links.join('\n')}
          onChange={e => edit({ links: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) })} placeholder="One link per line" />
      </div>

      {!readOnly && (
        <div className="flex items-center gap-2">
          {!autosave && <button type="button" className={btn.secondary} onClick={() => void save()} disabled={state === 'saving' || state === 'saved'}>Save corrections</button>}
          <span className={`text-[11px] ${state === 'error' ? 'text-rose-600' : 'text-muted-foreground'}`}>
            {state === 'saving' ? 'Saving…' : state === 'dirty' ? (autosave ? 'Unsaved — saving shortly' : 'Unsaved changes') : state === 'error' ? 'Not saved' : 'Saved'}
          </span>
        </div>
      )}
      <ErrorLine error={error} />
    </div>
  )
}

/** Photos for a report: thumbnails (from Drive, through Nerve), upload, the Drive folder. */
export function PhotosPanel({ report, photos, canUpload, onChange, driveReady }: {
  report: Report; photos: Photo[]; canUpload: boolean; driveReady: boolean
  onChange: (p: { photos: Photo[]; report?: Report }) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [credit, setCredit] = useState('')
  const input = useRef<HTMLInputElement>(null)

  async function upload(files: FileList | null) {
    if (!files?.length) return
    setBusy(true); setError(null)
    try { onChange(await desk.uploadPhotos(report.id, [...files], credit)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Upload failed.') }
    finally { setBusy(false); if (input.current) input.current.value = '' }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-medium text-foreground">Photos {photos.length > 0 && <span className="text-muted-foreground font-normal">({photos.length})</span>}</h3>
        {report.photo_folder_url && (
          <a href={report.photo_folder_url} target="_blank" rel="noreferrer" className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
            Drive folder <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
      {report.no_photos && <p className="text-xs text-muted-foreground inline-flex items-center gap-1"><ImageOff className="w-3.5 h-3.5" /> Marked as needing no photos.</p>}
      {photos.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {photos.map(p => (
            <figure key={p.id} className="relative group rounded-lg overflow-hidden border border-border bg-muted aspect-square">
              <img src={desk.photoUrl(p.id)} alt={p.name} loading="lazy" className="w-full h-full object-cover" />
              <figcaption className="absolute inset-x-0 bottom-0 bg-black/55 text-[#fff] text-[10px] px-1.5 py-0.5 truncate" title={`${p.name}${p.credit ? ` · ${p.credit}` : ''} · ${fmtWhen(p.created_at)}`}>
                {p.credit || p.name}
              </figcaption>
              {canUpload && (
                <button type="button" aria-label={`Remove ${p.name}`}
                  className="absolute top-1 right-1 p-1 rounded bg-black/60 text-[#fff] opacity-0 group-hover:opacity-100 focus:opacity-100"
                  onClick={async () => onChange({ photos: await desk.deletePhoto(p.id) })}>
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </figure>
          ))}
        </div>
      )}
      {canUpload && (driveReady ? (
        <div className="rounded-lg border border-dashed border-border p-3 space-y-2">
          <input className="hub-input text-xs" value={credit} onChange={e => setCredit(e.target.value)} placeholder="Photo credit / who sent them (optional)" />
          <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={e => void upload(e.target.files)} />
          <button type="button" className={btn.secondary} onClick={() => input.current?.click()} disabled={busy}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} {busy ? 'Uploading to Drive…' : 'Add photos'}
          </button>
          <p className="text-[11px] text-muted-foreground">They go into this report's own folder in the Content Desk Drive.</p>
        </div>
      ) : (
        <p className="text-[11px] text-amber-800 bg-amber-50 rounded-lg p-2 dark:bg-amber-950/30 dark:text-amber-200">
          Photo uploads start once a desk manager connects the content team's Google account (Content Desk → Settings).
        </p>
      ))}
      <ErrorLine error={error} />
    </div>
  )
}
