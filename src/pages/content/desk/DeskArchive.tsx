import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ChevronDown, ChevronRight, Download, ExternalLink, FileSpreadsheet, Loader2, RefreshCw, Search, Undo2, Upload } from 'lucide-react'
import {
  desk, fmtWhen, ARCHIVE_ROLE_LABEL,
  type ArchiveCell, type ArchivePage, type ArchiveRole, type ArchiveRow, type ArchiveTabPreview, type StoredDoc,
} from '@/lib/content-desk'
import { usePersistedState } from '@/hooks/usePersistedState'
import { DeskFrame, Empty, ErrorLine, btn } from './DeskShell'
import { DocChips } from './DeskHistory'

const ROLE_TONE: Record<ArchiveRole, string> = {
  topic: 'bg-muted text-foreground', raw: 'bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200',
  draft: 'bg-violet-100 text-violet-800 dark:bg-violet-950/40 dark:text-violet-200', photos: 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200',
  live: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200', status: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  medium: 'bg-teal-100 text-teal-800 dark:bg-teal-950/40 dark:text-teal-200', other: 'bg-muted text-muted-foreground',
}
const ROLE_ORDER: ArchiveRole[] = ['raw', 'draft', 'photos', 'live', 'medium', 'status', 'other']

function CellLink({ cell, short }: { cell: ArchiveCell; short?: boolean }) {
  const text = cell.text.length > 70 && short ? `${cell.text.slice(0, 68)}…` : cell.text
  return cell.url
    ? <a href={cell.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline break-words">{text}</a>
    : <span className="text-foreground break-words">{text}</span>
}

/**
 * Past work — the PU Internal Content Tracker brought into Nerve as a record
 * of the work done before the desk: every topic, its raw report, the drafts
 * and who prepared them, the photos and the live links. Copies of the linked
 * Google Docs are kept in Nerve, so the record holds even if a doc goes.
 */
export default function DeskArchive() {
  const [q, setQ] = usePersistedState<string>('content.desk.archive.q', '')
  const [tab, setTab] = usePersistedState<string>('content.desk.archive.tab', '')
  const [writer, setWriter] = usePersistedState<string>('content.desk.archive.writer', '')
  const [live, setLive] = usePersistedState<'' | 'yes' | 'no'>('content.desk.archive.live', '', { isValid: (v): v is '' | 'yes' | 'no' => v === '' || v === 'yes' || v === 'no' })
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ArchivePage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [importing, setImporting] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const [search, setSearch] = useState(q)

  // Typing settles for a moment before the list reloads.
  useEffect(() => { const t = window.setTimeout(() => { setQ(search); setPage(1) }, 300); return () => window.clearTimeout(t) }, [search, setQ])

  const load = useCallback(() => {
    setLoading(true)
    desk.archive({ q, tab, writer, live, page })
      .then(d => { setData(d); setError(null) })
      .catch(e => setError(e instanceof Error ? e.message : 'Could not load Past work.'))
      .finally(() => setLoading(false))
  }, [q, tab, writer, live, page])
  useEffect(() => { load() }, [load])

  // While copies are being taken, the counts move: look again every so often.
  const waiting = (data?.copies.pending ?? 0) > 0
  useEffect(() => {
    if (!waiting) return
    const t = window.setInterval(load, 20000)
    return () => window.clearInterval(t)
  }, [waiting, load])

  const pages = data ? Math.max(1, Math.ceil(data.total / data.per)) : 1
  const copies = data?.copies

  return (
    <DeskFrame title="Past work" subtitle="The PU Internal Content Tracker, kept in Nerve as the record of the work done before the desk."
      actions={data?.can_import && (
        <button type="button" className={btn.primary} onClick={() => setImporting(v => !v)}>
          <Upload className="w-4 h-4" /> {importing ? 'Close import' : 'Import the tracker'}
        </button>
      )}>
      {importing && <ImportPanel onDone={() => { setImporting(false); setPage(1); load() }} />}

      {data && data.total === 0 && !q && !tab && !writer && !live ? (importing ? null : (
        <Empty>
          Nothing imported yet.{data.can_import ? <> Use <b>Import the tracker</b> to bring the PU Internal Content Tracker in as the history of past work.</> : ' The Content Admin can import the old tracker sheet here.'}
        </Empty>
      )) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
              <input className="hub-input pl-8" placeholder="Search topics, titles, writers, status…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <select className="hub-input w-auto" value={tab} onChange={e => { setTab(e.target.value); setPage(1) }} aria-label="Tab">
              <option value="">All tabs</option>
              {data?.tabs.map(t => <option key={t.tab} value={t.tab}>{t.tab.trim()} ({t.n})</option>)}
            </select>
            <select className="hub-input w-auto" value={writer} onChange={e => { setWriter(e.target.value); setPage(1) }} aria-label="Prepared by">
              <option value="">Anyone</option>
              {data?.writers.map(w => <option key={w} value={w}>Prepared by {w}</option>)}
            </select>
            <select className="hub-input w-auto" value={live} onChange={e => { setLive(e.target.value as '' | 'yes' | 'no'); setPage(1) }} aria-label="Live">
              <option value="">Live or not</option>
              <option value="yes">Has a live link</option>
              <option value="no">No live link</option>
            </select>
            {loading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
          </div>

          {copies && (copies.stored + copies.pending + copies.failed > 0 || data?.can_import) && (
            <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1"><Archive className="w-3.5 h-3.5" /> {copies.stored} {copies.stored === 1 ? 'doc' : 'docs'} copied into Nerve</span>
              {copies.pending > 0 && <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> {copies.pending} waiting — copied in the background, about 40 every 5 minutes</span>}
              {copies.failed > 0 && <span className="text-rose-600">{copies.failed} could not be opened by the content team's Google account</span>}
              {data?.can_import && <CopyAll onDone={load} />}
            </div>
          )}

          <ErrorLine error={error} />

          <div className="hub-card p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                <tr>
                  <th className="text-left font-medium px-3 py-2 w-[34%]">Topic</th>
                  <th className="text-left font-medium px-3 py-2">Raw</th>
                  <th className="text-left font-medium px-3 py-2">Prepared by</th>
                  <th className="text-left font-medium px-3 py-2">Live</th>
                  <th className="text-left font-medium px-3 py-2">Status</th>
                  <th className="text-left font-medium px-3 py-2">In Nerve</th>
                </tr>
              </thead>
              <tbody>
                {data?.rows.map(r => <EntryRow key={r.id} row={r} open={open === r.id} onToggle={() => setOpen(o => o === r.id ? null : r.id)} />)}
                {data && data.rows.length === 0 && (
                  <tr><td colSpan={6} className="px-3 py-8 text-center text-muted-foreground text-sm">Nothing matches those filters.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {data && data.total > 0 && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{data.total} {data.total === 1 ? 'entry' : 'entries'}</span>
              <div className="flex items-center gap-2">
                <button type="button" className={btn.small} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
                <span>Page {page} of {pages}</span>
                <button type="button" className={btn.small} disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
              </div>
            </div>
          )}

          {data && data.imports.length > 0 && <Imports page={data} onChanged={load} />}
        </>
      )}
    </DeskFrame>
  )
}

function EntryRow({ row, open, onToggle }: { row: ArchiveRow; open: boolean; onToggle: () => void }) {
  const raw = row.cells.find(c => c.role === 'raw')
  const live = row.cells.filter(c => c.role === 'live')
  const kept = row.copies.stored
  return (
    <>
      <tr className={`border-b border-border align-top hover:bg-accent/40 cursor-pointer ${open ? 'bg-accent/30' : ''}`} onClick={onToggle}>
        <td className="px-3 py-2">
          <div className="flex items-start gap-1.5">
            {open ? <ChevronDown className="w-3.5 h-3.5 mt-1 shrink-0 text-muted-foreground" /> : <ChevronRight className="w-3.5 h-3.5 mt-1 shrink-0 text-muted-foreground" />}
            <div className="min-w-0">
              <div className="text-foreground leading-snug">{row.topic}</div>
              <div className="text-[11px] text-muted-foreground">{row.tab.trim()} · row {row.row_no}</div>
            </div>
          </div>
        </td>
        <td className="px-3 py-2 text-xs max-w-[180px]" onClick={e => e.stopPropagation()}>{raw ? <CellLink cell={raw} short /> : <span className="text-muted-foreground">—</span>}</td>
        <td className="px-3 py-2 text-xs">
          {row.writers.length ? row.writers.join(', ') : <span className="text-muted-foreground">—</span>}
        </td>
        <td className="px-3 py-2 text-xs max-w-[240px]" onClick={e => e.stopPropagation()}>
          {live.length ? (
            <div className="space-y-0.5">{live.slice(0, 2).map((c, i) => <div key={i}><CellLink cell={c} short /></div>)}{live.length > 2 && <div className="text-muted-foreground">+{live.length - 2} more</div>}</div>
          ) : <span className="text-muted-foreground">—</span>}
        </td>
        <td className="px-3 py-2 text-xs text-muted-foreground max-w-[160px]">{row.status || '—'}</td>
        <td className="px-3 py-2 text-xs whitespace-nowrap">
          {kept > 0 && <span className="text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1"><Archive className="w-3 h-3" />{kept}</span>}
          {row.copies.pending > 0 && <span className="text-muted-foreground ml-1.5 inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />{row.copies.pending}</span>}
          {row.copies.failed > 0 && <span className="text-rose-600 ml-1.5" title="Could not be opened by the content team's Google account">✕{row.copies.failed}</span>}
          {!kept && !row.copies.pending && !row.copies.failed && <span className="text-muted-foreground">—</span>}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-border bg-accent/20">
          <td colSpan={6} className="px-3 py-3"><EntryDetail id={row.id} /></td>
        </tr>
      )}
    </>
  )
}

/** Everything the sheet held for one topic, and the copies kept in Nerve. */
function EntryDetail({ id }: { id: number }) {
  const [d, setD] = useState<{ entry: ArchiveRow; documents: StoredDoc[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    desk.archiveEntry(id).then(setD).catch(e => setError(e instanceof Error ? e.message : 'Could not load the entry.'))
  }, [id])
  useEffect(() => { load() }, [load])
  if (error) return <ErrorLine error={error} />
  if (!d) return <p className="text-xs text-muted-foreground">Loading…</p>
  const groups = ROLE_ORDER.map(role => [role, d.entry.cells.filter(c => c.role === role)] as const).filter(([, cells]) => cells.length)
  return (
    <div className="grid gap-4 md:grid-cols-[1fr_minmax(220px,320px)]">
      <dl className="space-y-2 text-xs">
        {groups.map(([role, cells]) => (
          <div key={role} className="grid grid-cols-[110px_1fr] gap-2">
            <dt><span className={`hub-badge ${ROLE_TONE[role]}`}>{ARCHIVE_ROLE_LABEL[role]}</span></dt>
            <dd className="space-y-1">
              {cells.map((c, i) => (
                <div key={i}>
                  <span className="text-muted-foreground">{c.label}: </span><CellLink cell={c} />
                  {c.row !== d.entry.row_no && <span className="text-muted-foreground"> · row {c.row}</span>}
                </div>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <div>
        <h4 className="text-[11px] uppercase tracking-widest text-muted-foreground">Kept in Nerve</h4>
        {d.documents.length
          ? <DocChips docs={d.documents} onRetry={doc => { desk.retryDoc(doc.id).then(load).catch(() => undefined) }} />
          : <p className="text-xs text-muted-foreground mt-1">No copies yet. The linked Google Docs are copied when the import keeps copies.</p>}
        <p className="text-[11px] text-muted-foreground mt-2">Imported from the {d.entry.tab.trim()} tab, row {d.entry.row_no} · updated {fmtWhen(d.entry.updated_at)}</p>
      </div>
    </div>
  )
}

function CopyAll({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className={btn.small} disabled={busy} onClick={async () => {
        setBusy(true); setMsg(null)
        try {
          const r = await desk.archiveCopies()
          setMsg(r.queued ? `${r.queued} more ${r.queued === 1 ? 'doc' : 'docs'} queued.` : 'Every linked doc is already copied or queued.')
          onDone()
        } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not start the copies.') } finally { setBusy(false) }
      }}>
        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Copy the linked docs now
      </button>
      {msg && <span>{msg}</span>}
    </span>
  )
}

function Imports({ page, onChanged }: { page: ArchivePage; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <details className="hub-card">
      <summary className="cursor-pointer text-sm text-foreground">Imports ({page.imports.filter(i => i.status === 'imported').length})</summary>
      <ErrorLine error={error} />
      <ul className="mt-3 divide-y divide-border text-xs">
        {page.imports.map(i => (
          <li key={i.id} className="py-2 flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="text-foreground inline-flex items-center gap-1.5"><FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />{i.name}</div>
              <div className="text-muted-foreground">
                {i.status === 'undone' ? 'Undone' : `${i.added} new, ${i.updated} updated${i.entries === 0 ? ' · since re-imported' : ''}`} · {i.tabs.map(t => t.trim()).join(', ')} ·
                {' '}{i.source === 'google' ? 'read from Google Sheets' : 'uploaded file'} · {i.created_by_name ?? 'someone'} · {fmtWhen(i.imported_at ?? i.created_at)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {i.has_file && <a className={btn.small} href={desk.archiveFileUrl(i.id)}><Download className="w-3 h-3" /> Original file</a>}
              {i.sheet_url && <a className={btn.small} href={i.sheet_url} target="_blank" rel="noreferrer"><ExternalLink className="w-3 h-3" /> Sheet</a>}
              {page.can_import && i.status === 'imported' && (i.entries ?? 0) > 0 && (
                <button type="button" className={btn.small} onClick={async () => {
                  if (!window.confirm(`Undo “${i.name}”? The ${i.entries ?? ''} entries it last wrote, and their copies, are removed from Past work.`)) return
                  try { await desk.undoArchive(i.id); onChanged() } catch (e) { setError(e instanceof Error ? e.message : 'Could not undo.') }
                }}><Undo2 className="w-3 h-3" /> Undo</button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </details>
  )
}

/* ── Importing ─────────────────────────────────────────────────────────────
   Upload the .xlsx (Google Sheets: File → Download → Microsoft Excel), or let
   Nerve read the sheet through the content team's Google account — that way
   the smart-chip links come through too. Check the preview, then import. */

function ImportPanel({ onDone }: { onDone: () => void }) {
  const [sheetUrl, setSheetUrl] = useState('')
  const [preview, setPreview] = useState<{ import_id: number; name: string; source: 'file' | 'google'; tabs: ArchiveTabPreview[] } | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [keepCopies, setKeepCopies] = useState(true)
  const [busy, setBusy] = useState<'file' | 'google' | 'import' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => { desk.settings().then(s => { if (s.google.sheet?.url) setSheetUrl(u => u || s.google.sheet!.url) }).catch(() => undefined) }, [])

  function show(p: NonNullable<typeof preview>) {
    setPreview(p)
    setChosen(new Set(p.tabs.map(t => t.tab)))
    setResult(null)
  }
  async function fromFile(f: File) {
    setBusy('file'); setError(null)
    try { show(await desk.previewArchiveFile(f)) } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the file.') } finally { setBusy(null) }
  }
  async function fromSheet() {
    setBusy('google'); setError(null)
    try { show(await desk.previewArchiveSheet(sheetUrl)) } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the sheet.') } finally { setBusy(null) }
  }
  const totals = useMemo(() => {
    const t = preview?.tabs.filter(x => chosen.has(x.tab)) ?? []
    return { entries: t.reduce((n, x) => n + x.entries, 0), files: t.reduce((n, x) => n + x.google_files, 0) }
  }, [preview, chosen])

  async function commit() {
    if (!preview) return
    setBusy('import'); setError(null)
    try {
      const r = await desk.commitArchive(preview.import_id, [...chosen], keepCopies)
      setResult(`Imported: ${r.added} new, ${r.updated} updated.${r.queued ? ` ${r.queued} linked docs are being copied into Nerve in the background.` : ''}`)
      setPreview(null)
      window.setTimeout(onDone, 1800)
    } catch (e) { setError(e instanceof Error ? e.message : 'The import failed.') } finally { setBusy(null) }
  }

  return (
    <div className="hub-card space-y-4">
      <div>
        <h2 className="text-sm font-medium text-foreground">Import the PU Internal Content Tracker</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Every tab is read on its own: Nerve finds each tab's header row, works out the columns (topic, raw information, “Prepared by …”, photos, live link, status, Medium) and folds rows with a blank topic into the topic above.
          Importing the same sheet again updates what changed — nothing is added twice.
        </p>
      </div>

      {!preview && (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="text-sm text-foreground font-medium">Upload the file</div>
            <p className="text-xs text-muted-foreground">In Google Sheets: File → Download → Microsoft Excel (.xlsx). A .csv works too, but keeps only links written out in full.</p>
            <input ref={fileInput} type="file" accept=".xlsx,.xls,.ods,.csv" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) fromFile(f) }} />
            <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => fileInput.current?.click()}>
              {busy === 'file' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Choose the tracker file
            </button>
          </div>
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="text-sm text-foreground font-medium">Or read it from Google Sheets</div>
            <p className="text-xs text-muted-foreground">Through the content team's Google account (Desk settings). Keeps the links behind smart chips, which a download can drop.</p>
            <div className="flex gap-2">
              <input className="hub-input" placeholder="https://docs.google.com/spreadsheets/d/…" value={sheetUrl} onChange={e => setSheetUrl(e.target.value.trim())} />
              <button type="button" className={btn.secondary} disabled={!!busy || !sheetUrl} onClick={fromSheet}>
                {busy === 'google' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />} Read
              </button>
            </div>
          </div>
        </div>
      )}

      {preview && (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            <b className="text-foreground">{preview.name}</b> · {preview.source === 'google' ? 'read from Google Sheets' : 'uploaded file'} · choose the tabs to import.
          </div>
          {preview.tabs.map(t => (
            <label key={t.tab} className={`block rounded-lg border p-3 cursor-pointer ${chosen.has(t.tab) ? 'border-blue-400 bg-blue-50/40 dark:bg-blue-950/20' : 'border-border'}`}>
              <div className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={chosen.has(t.tab)} onChange={e => setChosen(s => { const n = new Set(s); if (e.target.checked) n.add(t.tab); else n.delete(t.tab); return n })} />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="text-sm text-foreground">
                    <b>{t.tab.trim()}</b> — {t.entries} {t.entries === 1 ? 'topic' : 'topics'} from {t.rows} rows · {t.links} links ({t.google_files} Google files)
                    <span className="text-muted-foreground text-xs"> · {t.header_row ? `header on row ${t.header_row}` : 'no header row — read by position'}{t.skipped ? ` · ${t.skipped} title-only rows left out` : ''}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {t.columns.filter(c => c.header).map(c => (
                      <span key={c.index} className={`hub-badge ${ROLE_TONE[c.role]}`} title={ARCHIVE_ROLE_LABEL[c.role]}>{c.header.trim()} → {c.role === 'draft' && c.by ? `draft by ${c.by}` : ARCHIVE_ROLE_LABEL[c.role]}</span>
                    ))}
                  </div>
                  <ul className="text-xs space-y-1">
                    {t.sample.slice(0, 3).map(e => (
                      <li key={e.key} className="text-muted-foreground">
                        <span className="text-foreground">{e.topic}</span>
                        {e.rows > 1 && <> · {e.rows} rows</>}
                        {' '}· {e.cells.filter(c => c.url).length} links{e.status && <> · {e.status}</>}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </label>
          ))}
          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <input type="checkbox" className="mt-1" checked={keepCopies} onChange={e => setKeepCopies(e.target.checked)} />
            <span>
              Keep a copy of every linked Google Doc in Nerve ({totals.files} files)
              <span className="block text-xs text-muted-foreground">Each doc is saved as a PDF and as text, in the background (about 40 every 5 minutes). Docs the content team's Google account can't open are listed, with a retry.</span>
            </span>
          </label>
          <div className="flex items-center gap-2">
            <button type="button" className={btn.primary} disabled={busy === 'import' || !chosen.size} onClick={commit}>
              {busy === 'import' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />} Import {totals.entries} {totals.entries === 1 ? 'topic' : 'topics'}
            </button>
            <button type="button" className={btn.secondary} disabled={busy === 'import'} onClick={() => setPreview(null)}>Start again</button>
          </div>
        </div>
      )}
      <ErrorLine error={error} />
      {result && <p className="text-sm text-emerald-700 dark:text-emerald-300">{result}</p>}
    </div>
  )
}
