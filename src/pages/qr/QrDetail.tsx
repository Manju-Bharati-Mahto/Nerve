import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import {
  ArrowLeft, Copy, Check, Download, Pause, Play, Archive, Loader2, History, Pencil, ExternalLink, Inbox, Ticket,
  CopyPlus, ShieldAlert, ShieldCheck, UserCog, RotateCcw, Send, Printer,
} from 'lucide-react'
import {
  qrApi, type QrCode, type QrVersion, type QrAuditEntry, type QrLifetimeMode,
  type DestinationPayload, type QrSubmission, type QrUsageMode, type QrResetPeriod, type QrUsageSummary,
} from '@/lib/qr-api'
import DestinationEditor from './DestinationEditor'
import { useQrAccess } from './QrAccess'

const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s

export default function QrDetail() {
  const { id = '' } = useParams()
  const [qr, setQr] = useState<QrCode | null>(null)
  const [versions, setVersions] = useState<QrVersion[]>([])
  const [audit, setAudit] = useState<QrAuditEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    qrApi.get(id)
      .then(r => { setQr(r.qr); setVersions(r.versions); setAudit(r.audit) })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [id])
  useEffect(load, [load])

  if (loading) return <div className="hub-card flex items-center gap-2 text-sm text-muted-foreground py-10 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
  if (error || !qr) return <div className="hub-card text-sm text-rose-600">{error ?? 'Not found.'}</div>

  return (
    <div className="animate-fade-in space-y-6 max-w-4xl">
      <Link to="/qr" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" /> All QR codes
      </Link>

      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-serif text-foreground">{qr.title}</h1>
          <p className="text-sm text-muted-foreground">
            {qr.team ? `${cap(qr.team)} · ` : ''}{qr.lifetime_mode === 'permanent' ? 'Permanent' : `Temporary`} · {cap(qr.state)}
          </p>
        </div>
      </div>

      {qr.state === 'draft' && (
        <div className="hub-card border-sky-300 bg-sky-50 flex items-center justify-between gap-3">
          <p className="text-sm text-sky-800">This code is a <b>draft</b> — its link won't open until you publish it.</p>
          <button onClick={() => qrApi.publish(qr.qr_id).then(load)}
            className="text-sm px-3.5 py-2 rounded-lg bg-sky-600 text-white hover:opacity-90 inline-flex items-center gap-1.5"><Send className="w-4 h-4" /> Publish</button>
        </div>
      )}
      {qr.state === 'suspended' && (
        <div className="hub-card border-rose-300 bg-rose-50 text-sm text-rose-700 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4" /> This code is <b>suspended</b> pending review and will not open. Only a department admin or Super Admin can lift it.
        </div>
      )}

      <QrStats id={qr.qr_id} />

      <div className="grid md:grid-cols-[220px_1fr] gap-6">
        <QrArtwork qr={qr} onChanged={load} />
        <div className="space-y-6">
          <PublicUrl url={qr.public_url} />
          <Destination qr={qr} onSaved={load} />
          <Lifecycle qr={qr} onChanged={load} />
          <Usage qr={qr} onChanged={load} />
          <Manage qr={qr} onChanged={load} />
        </div>
      </div>

      {qr.destination_type === 'form' && <Submissions id={qr.qr_id} />}

      <VersionsAndAudit versions={versions} audit={audit} qrId={qr.qr_id} onRestore={load} />
    </div>
  )
}

/* ─── Per-code activity (§7) ──────────────────────────────────────────────── */
function QrStats({ id }: { id: string }) {
  const [c, setC] = useState<Record<string, number> | null>(null)
  useEffect(() => { qrApi.qrAnalytics(id).then(r => setC(r.byType)).catch(() => {}) }, [id])
  if (!c) return null
  const n = (k: string) => c[k] ?? 0
  const tiles = [
    { label: 'Scans', value: n('qr_resolved') },
    { label: 'Page views', value: n('page_view') },
    { label: 'Link clicks', value: n('social_link_click') },
    { label: 'Redemptions', value: n('redemption_granted') },
    { label: 'Responses', value: n('form_submitted') },
    { label: 'Downloads', value: n('file_download') + n('vcard_download') },
  ]
  return (
    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
      {tiles.map(t => (
        <div key={t.label} className="rounded-lg bg-muted/50 px-2.5 py-2">
          <div className="text-lg font-serif text-foreground leading-none">{t.value}</div>
          <div className="text-[10px] text-muted-foreground mt-1">{t.label}</div>
        </div>
      ))}
    </div>
  )
}

/* ─── QR image + export + appearance (UX-01) ──────────────────────────────── */
function QrArtwork({ qr, onChanged }: { qr: QrCode; onChanged: () => void }) {
  const id = qr.qr_id, title = qr.title
  const svgUrl = `${qrApi.svgUrl(id)}?v=${encodeURIComponent(qr.updated_at)}`
  const [dark, setDark] = useState(qr.appearance?.dark || '#000000')
  const [light, setLight] = useState(qr.appearance?.light || '#ffffff')
  const [logo, setLogo] = useState(qr.appearance?.logo || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const download = (href: string, name: string) => { const a = document.createElement('a'); a.href = href; a.download = name; a.click() }
  const downloadPng = async () => {
    const svgText = await (await fetch(svgUrl, { credentials: 'same-origin' })).text()
    const objUrl = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }))
    const img = new Image()
    img.onload = () => {
      const size = 1024
      const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = light; ctx.fillRect(0, 0, size, size); ctx.drawImage(img, 0, 0, size, size)
      URL.revokeObjectURL(objUrl)
      download(canvas.toDataURL('image/png'), `${title.replace(/[^\w.-]+/g, '_')}.png`)
    }
    img.src = objUrl
  }
  const applyColours = () => {
    setErr(null); setBusy(true)
    qrApi.setAppearance(id, { dark, light, scale: qr.appearance?.scale ?? 10, logo: logo.trim() || undefined })
      .then(onChanged).catch(e => setErr(e.message)).finally(() => setBusy(false))
  }

  return (
    <div className="hub-card flex flex-col items-center gap-3">
      <img src={svgUrl} alt={`QR code for ${title}`} className="w-40 h-40" />
      <div className="flex gap-2">
        <button onClick={() => download(svgUrl, `${title.replace(/[^\w.-]+/g, '_')}.svg`)}
          className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent"><Download className="w-3.5 h-3.5" /> SVG</button>
        <button onClick={downloadPng}
          className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent"><Download className="w-3.5 h-3.5" /> PNG</button>
        <a href={qrApi.printUrl(id)} target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent"><Printer className="w-3.5 h-3.5" /> Print</a>
      </div>
      <div className="w-full border-t border-border pt-3 space-y-2">
        <div className="flex items-center justify-center gap-3 text-xs">
          <label className="flex items-center gap-1.5">Dark <input type="color" value={dark} onChange={e => setDark(e.target.value)} className="w-7 h-7 rounded border border-border" /></label>
          <label className="flex items-center gap-1.5">Light <input type="color" value={light} onChange={e => setLight(e.target.value)} className="w-7 h-7 rounded border border-border" /></label>
          <button onClick={applyColours} disabled={busy} className="text-xs px-2.5 py-1.5 rounded-lg border border-border hover:bg-accent">Apply</button>
        </div>
        <input className="hub-input text-xs" placeholder="Centre logo — https:// image URL (optional)"
          value={logo} onChange={e => setLogo(e.target.value)} aria-label="Centre logo image URL" />
        <p className="text-[10px] text-muted-foreground text-center">A logo switches the code to high error-correction (H) so it still scans.</p>
        {err && <p className="text-[11px] text-rose-600 text-center">{err}</p>}
      </div>
      <p className="text-[11px] text-muted-foreground text-center">SVG, PNG and print all resolve to the same URL.</p>
    </div>
  )
}

function PublicUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div>
      <label className="hub-label">Printed URL (never changes)</label>
      <div className="flex items-center gap-2 mt-1">
        <code className="flex-1 text-xs bg-muted rounded-lg px-3 py-2 truncate">{url}</code>
        <button onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
          className="p-2 rounded-lg border border-border hover:bg-accent">
          {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4 text-muted-foreground" />}
        </button>
      </div>
    </div>
  )
}

/* ─── Edit destination — URL/token stay the same ──────────────────────────── */
function Destination({ qr, onSaved }: { qr: QrCode; onSaved: () => void }) {
  const [dest, setDest] = useState<DestinationPayload>({
    destinationType: qr.destination_type,
    destinationUrl: qr.destination_url || undefined,
    config: qr.destination_config,
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const save = () => {
    setErr(null); setPending(false); setBusy(true)
    qrApi.updateDestination(qr.qr_id, dest)
      .then(r => { if (r.pending) setPending(true); else onSaved() })
      .catch(e => setErr(e.message)).finally(() => setBusy(false))
  }
  return (
    <div>
      <label className="hub-label flex items-center gap-1.5 mb-1"><Pencil className="w-3.5 h-3.5" /> Destination</label>
      <DestinationEditor value={dest} onChange={setDest} />
      {err && <p className="text-xs text-rose-600 mt-1">{err}</p>}
      {pending && <p className="text-xs text-amber-600 mt-1">Sent for approval — a department approver must publish this change.</p>}
      <div className="flex items-center gap-3 mt-2">
        <button onClick={save} disabled={busy}
          className="text-sm px-3 py-2 rounded-lg bg-indigo-600 text-white hover:opacity-90 disabled:opacity-40">
          {busy ? 'Saving…' : 'Publish update'}
        </button>
        <a href={qr.public_url} target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ExternalLink className="w-3.5 h-3.5" /> Open public page
        </a>
      </div>
      <p className="text-[11px] text-muted-foreground mt-1">Publishing a change creates a new version — the printed QR is unaffected.</p>
    </div>
  )
}

/* ─── Usage & redemption limits (QR-11…22) ────────────────────────────────── */
function Usage({ qr, onChanged }: { qr: QrCode; onChanged: () => void }) {
  const [mode, setMode] = useState<QrUsageMode>(qr.usage_mode)
  const [limit, setLimit] = useState<string>(qr.usage_limit ? String(qr.usage_limit) : '')
  const [reset, setReset] = useState<QrResetPeriod>(qr.reset_period === 'none' ? 'day' : qr.reset_period)
  const [summary, setSummary] = useState<QrUsageSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => { qrApi.usage(qr.qr_id).then(r => setSummary(r.usage)).catch(() => {}) }, [qr.qr_id, qr.updated_at])

  const save = () => {
    setErr(null); setBusy(true)
    qrApi.setUsage(qr.qr_id, { mode, limit: limit ? Number(limit) : undefined, resetPeriod: reset })
      .then(() => onChanged()).catch(e => setErr(e.message)).finally(() => setBusy(false))
  }
  const doReset = () => { setBusy(true); qrApi.resetQuota(qr.qr_id).then(() => onChanged()).finally(() => setBusy(false)) }

  return (
    <div className="space-y-2">
      <label className="hub-label flex items-center gap-1.5"><Ticket className="w-3.5 h-3.5" /> Usage limit</label>
      {summary && summary.restricted && (
        <p className="text-[11px] text-muted-foreground">
          Used <b>{summary.used}</b>{summary.limit != null && <> of <b>{summary.limit}</b></>}
          {summary.remaining != null && <> · {summary.remaining} remaining</>}
          {summary.resetPeriod !== 'none' && <> · resets each {summary.resetPeriod}</>}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <select className="hub-input w-40" value={mode} onChange={e => setMode(e.target.value as QrUsageMode)}>
          <option value="unlimited">Unlimited</option>
          <option value="single">Single use</option>
          <option value="total">Total uses</option>
          <option value="recurring">Uses per period</option>
        </select>
        {(mode === 'total' || mode === 'recurring') && (
          <input className="hub-input w-24" type="number" min={1} placeholder="e.g. 5" value={limit} onChange={e => setLimit(e.target.value)} />
        )}
        {mode === 'recurring' && (
          <select className="hub-input w-28" value={reset} onChange={e => setReset(e.target.value as QrResetPeriod)}>
            <option value="day">per day</option><option value="week">per week</option><option value="month">per month</option>
          </select>
        )}
        <button onClick={save} disabled={busy} className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent">Apply</button>
        {summary?.restricted && <button onClick={doReset} disabled={busy} className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent text-muted-foreground">Reset counter</button>}
      </div>
      {err && <p className="text-xs text-rose-600">{err}</p>}
      <p className="text-[11px] text-muted-foreground">Restricted codes show a confirmation gate before opening; a scan or refresh never consumes a use.</p>
    </div>
  )
}

/* ─── Manage: duplicate, suspend, transfer (page 8 — Operate) ─────────────── */
function Manage({ qr, onChanged }: { qr: QrCode; onChanged: () => void }) {
  const navigate = useNavigate()
  const { access } = useQrAccess()
  const isAdmin = !!access?.canManageAccess || !!access?.canManageTeam
  const [busy, setBusy] = useState(false)
  const [members, setMembers] = useState<{ id: string; full_name: string; email: string }[]>([])
  const [transferTo, setTransferTo] = useState('')

  useEffect(() => {
    if (isAdmin && qr.team) qrApi.teamAccess(qr.team).then(r => setMembers(r.members)).catch(() => {})
  }, [isAdmin, qr.team])

  const run = (p: Promise<unknown>, after?: (r: unknown) => void) => {
    setBusy(true); p.then(r => after?.(r)).catch(() => {}).finally(() => setBusy(false))
  }

  return (
    <div className="space-y-2">
      <label className="hub-label">Manage</label>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} onClick={() => run(qrApi.duplicate(qr.qr_id), (r) => navigate(`/qr/${(r as { qr: QrCode }).qr.qr_id}`))}
          className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-accent"><CopyPlus className="w-3.5 h-3.5" /> Duplicate</button>
        {isAdmin && (qr.state === 'suspended'
          ? <button disabled={busy} onClick={() => run(qrApi.unsuspend(qr.qr_id), onChanged)}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-emerald-300 text-emerald-700 hover:bg-emerald-50"><ShieldCheck className="w-3.5 h-3.5" /> Lift suspension</button>
          : <button disabled={busy || qr.state === 'archived'} onClick={() => run(qrApi.suspend(qr.qr_id), onChanged)}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-40"><ShieldAlert className="w-3.5 h-3.5" /> Suspend</button>)}
      </div>
      {isAdmin && members.length > 0 && (
        <div className="flex gap-2 items-center">
          <UserCog className="w-4 h-4 text-muted-foreground shrink-0" />
          <select className="hub-input flex-1 text-xs" value={transferTo} onChange={e => setTransferTo(e.target.value)}>
            <option value="">Transfer ownership to…</option>
            {members.map(m => <option key={m.id} value={m.id}>{m.full_name || m.email}</option>)}
          </select>
          <button disabled={busy || !transferTo} onClick={() => run(qrApi.transfer(qr.qr_id, transferTo), () => { setTransferTo(''); onChanged() })}
            className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent disabled:opacity-40">Transfer</button>
        </div>
      )}
    </div>
  )
}

/* ─── Form submissions ────────────────────────────────────────────────────── */
function Submissions({ id }: { id: string }) {
  const [rows, setRows] = useState<QrSubmission[]>([])
  const [loading, setLoading] = useState(true)
  useEffect(() => { qrApi.submissions(id).then(r => setRows(r.submissions)).catch(() => {}).finally(() => setLoading(false)) }, [id])
  const keys = Array.from(new Set(rows.flatMap(r => Object.keys(r.data))))
  return (
    <div className="hub-card">
      <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-1.5"><Inbox className="w-4 h-4" /> Responses ({rows.length})</h2>
      {loading ? <p className="text-xs text-muted-foreground">Loading…</p>
        : rows.length === 0 ? <p className="text-xs text-muted-foreground">No responses yet.</p>
        : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-muted-foreground border-b border-border">
                <th className="py-2 pr-3">When</th>{keys.map(k => <th key={k} className="py-2 pr-3">{k}</th>)}
              </tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className="border-b border-border/60">
                    <td className="py-2 pr-3 text-muted-foreground whitespace-nowrap">{new Date(r.created_at).toLocaleString()}</td>
                    {keys.map(k => <td key={k} className="py-2 pr-3">{r.data[k] ?? ''}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  )
}

/* ─── Lifecycle + lifetime ────────────────────────────────────────────────── */
function Lifecycle({ qr, onChanged }: { qr: QrCode; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const act = (fn: Promise<unknown>) => { setBusy(true); fn.then(onChanged).finally(() => setBusy(false)) }

  const [mode, setMode] = useState<QrLifetimeMode>(qr.lifetime_mode)
  const [expiresAt, setExpiresAt] = useState(qr.expires_at ? qr.expires_at.slice(0, 16) : '')

  return (
    <div className="space-y-3">
      <label className="hub-label">Lifecycle</label>
      <div className="flex flex-wrap gap-2">
        {qr.state === 'paused'
          ? <button disabled={busy} onClick={() => act(qrApi.setState(qr.qr_id, 'active'))}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-accent"><Play className="w-3.5 h-3.5" /> Resume</button>
          : <button disabled={busy || qr.state === 'archived'} onClick={() => act(qrApi.setState(qr.qr_id, 'paused'))}
              className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-accent disabled:opacity-40"><Pause className="w-3.5 h-3.5" /> Pause</button>}
        <button disabled={busy || qr.state === 'archived'} onClick={() => act(qrApi.setState(qr.qr_id, 'archived'))}
          className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-border hover:bg-accent disabled:opacity-40"><Archive className="w-3.5 h-3.5" /> Archive</button>
      </div>

      <div className="flex flex-wrap items-end gap-2 pt-1">
        <div>
          <span className="text-[11px] text-muted-foreground">Lifetime</span>
          <select className="hub-input mt-0.5" value={mode} onChange={e => setMode(e.target.value as QrLifetimeMode)}>
            <option value="permanent">Permanent</option>
            <option value="temporary">Temporary</option>
          </select>
        </div>
        {mode === 'temporary' && (
          <div>
            <span className="text-[11px] text-muted-foreground">Expires</span>
            <input type="datetime-local" className="hub-input mt-0.5" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} />
          </div>
        )}
        <button disabled={busy} onClick={() => act(qrApi.setLifetime(qr.qr_id, mode, mode === 'temporary' ? expiresAt : null))}
          className="text-xs px-3 py-2 rounded-lg border border-border hover:bg-accent">Apply</button>
      </div>
    </div>
  )
}

/* ─── Versions & audit ────────────────────────────────────────────────────── */
function VersionsAndAudit({ versions, audit, qrId, onRestore }: {
  versions: QrVersion[]; audit: QrAuditEntry[]; qrId: string; onRestore: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const restore = (vid: string) => { setBusy(vid); qrApi.restore(qrId, vid).then(onRestore).finally(() => setBusy(null)) }
  const label = (v: QrVersion) => v.destination_type === 'url' ? v.destination_url
    : `${v.destination_type}: ${v.destination_config.displayName || v.destination_config.contact?.name || v.destination_config.file?.title || '(page)'}`
  return (
    <div className="grid md:grid-cols-2 gap-5">
      <div className="hub-card">
        <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-1.5"><History className="w-4 h-4" /> Destination history</h2>
        <ul className="space-y-2">
          {versions.map((v, i) => (
            <li key={v.version_id} className="text-xs flex items-start justify-between gap-2">
              <span>
                <span className="text-muted-foreground">{new Date(v.created_at).toLocaleString()} </span>
                {i === 0 && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 mr-1">current</span>}
                <span className="text-foreground break-all">{label(v)}</span>
              </span>
              {i !== 0 && (
                <button disabled={busy === v.version_id} onClick={() => restore(v.version_id)}
                  className="shrink-0 inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border border-border hover:bg-accent text-muted-foreground"><RotateCcw className="w-3 h-3" /> Restore</button>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className="hub-card">
        <h2 className="text-sm font-semibold text-foreground mb-3">Audit log</h2>
        <ul className="space-y-2">
          {audit.map(a => (
            <li key={a.id} className="text-xs">
              <span className="text-muted-foreground">{new Date(a.created_at).toLocaleString()} · </span>
              <span className="font-medium text-foreground">{a.action.replace(/_/g, ' ')}</span>
              {a.after_val && <span className="text-muted-foreground"> → {a.after_val}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
